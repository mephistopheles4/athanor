# Run modules

The code defines runtime behaviour. The [threat model](../../threat-model.md)
holds the boundaries in detail, and the README's
[How a run works](../../../README.md#how-a-run-works) and
[Exit codes](../../../README.md#exit-codes) are the user's view.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Run flow and result | [`src/index.ts`](../../../src/index.ts) (`run`, `runInner`, `copyStep`, `RunResult`) | Calls each step in order, holds the time limit and the 60-second grace, starts the container once the slot is held, copies out, removes the container, and builds the result, an error or an interrupt at any step included. Leaves the image, the snapshot and a base to `snapshot`, the configuration to `configuration`, and the owner label, the queue, the slot, the run file and the engine checks to `machine`. `status` and `prune` in the same file are not this part's. |
| Container settings | [`src/container-settings.ts`](../../../src/container-settings.ts) | The test's `docker run` options, the container's name and labels, the six kept capabilities, the ten proxy names, the boot marker, the work line and the boot script. The two base boot scripts' git block is `snapshot`'s (ADR 0032); the label values come from `machine`'s run file. |
| Container run | [`src/container-run.ts`](../../../src/container-run.ts) | Starts the container, pipes the snapshot's tar stream in, strips the marker and work line from stderr, ends the container at the time limit or on an interrupt, reads how it ended and turns that into an outcome. Leaves making the tar stream (`tarStream` in `src/git.ts`) to `snapshot`. |
| Copy-out | [`src/copy-out.ts`](../../../src/copy-out.ts) | Checks the `--output` folder, reads the work line, runs `docker cp` by the container's ID, reads each tar stream, writes the files, and removes what it made on a refusal. Holds the name rules (`checkOutputs`, `showName`): `configuration` calls them when it reads a command's `outputs` and a server's `writable` list, and `snapshot` and `serve` also use `showName` in their messages. Reading `maxOutputMegabytes` is `configuration`'s. |
| Container calls | [`src/docker.ts`](../../../src/docker.ts) (`clearSlotContainer`, `removeContainer`, `readExit`, `firstLine`, `shown`) | Removes a leftover athanor container on the slot, removes the run's container, reads its exit, `OOMKilled` and ID, and quotes Docker's text without a login. The engine and builder checks and the container lists are `machine`'s, the image calls `snapshot`'s, and the server calls `serve`'s. |
| Child processes | [`src/proc.ts`](../../../src/proc.ts) | Starts every program from an argument array with no shell, decodes captured output once, names a program PATH does not hold, and pipes one program's output into another's input. Every part uses it. |
| Errors and exit codes | [`src/errors.ts`](../../../src/errors.ts) | `AthanorError` with its required `next`, and athanor's own exit codes: 75, 124, 125, 130 and 137. |
| Command line | [`src/cli.ts`](../../../src/cli.ts) (`parseArgs`, `main`, `runCommand`, `resultLine`) | Parses every subcommand's arguments, handles the stop signals, prints progress, the result line and the `NEXT:` line, writes the `--json` object, and returns the exit code. The lines `status` prints are `machine`'s, and `serve`'s are `serve`'s. |

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| athanor and the test container | Out: the snapshot's tar stream on stdin, the test command's arguments, `ATHANOR_GRACE_LIMIT`, the empty proxy names and the run's labels, which also sit in the engine's record of the container. The test code runs as the image's user with six capabilities and no network, mount or socket. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [Scope](../../threat-model.md#scope) |
| The test container and the caller | In: the test's stdout and stderr, streamed as written with the marker and work line taken out, then the result. With `--json` the test's stdout goes to stderr. What athanor prints goes to its caller and, for an agent session, on to its model provider. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [Scope](../../threat-model.md#scope) |
| The stopped container and the `--output` folder | In: the files `docker cp` reads out of each declared output, checked by name, type, size, count and time, never by content. The folder is new, under a parent the caller picks, and its access rules are the machine's. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [Accepted threat classes](../../threat-model.md#accepted-threat-classes) |
| The test container and the network | Nothing: the container has `--network none`, so the snapshot and a base's history cannot leave it that way. | [What athanor exposes on the network](../../threat-model.md#what-athanor-exposes-on-the-network) · [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| athanor and `git` and `docker` | Argument arrays with no shell, started by name from PATH. On Windows, or with a relative PATH entry, a program file in the repo or the working folder can start in their place. | [Scope](../../threat-model.md#scope) |
| The caller and the CLI | Arguments, `ATHANOR_OWNER`, `ATHANOR_MAX_WAIT`, `ATHANOR_CONFIG` and the stop signals; back, stderr lines, one JSON object on stdout with `--json`, and the exit code. The caller and its environment are the machine's. | [Scope](../../threat-model.md#scope) |
| The run and the other parts | In this process: the image tag and the tar stream from `snapshot`, the run configuration from `configuration`, and the slot, the run file and the pinned Docker environment from `machine`. | [`snapshot`](../snapshot/03-modules.md) · [`configuration`](../configuration/03-modules.md) · [`machine`](../machine/03-modules.md) |
