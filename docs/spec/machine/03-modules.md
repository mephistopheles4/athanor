# Machine modules

The [threat model](../../threat-model.md) owns the boundaries in detail, and
the README's [Who holds a slot](../../../README.md#who-holds-a-slot),
[Machine configuration](../../../README.md#machine-configuration) and
[Platforms and the Docker engine](../../../README.md#platforms-and-the-docker-engine)
say what a user sees. The code defines runtime behaviour. Paths below are
under `src/` unless they say otherwise.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Slot locks | [`slots.ts`](../../../src/slots.ts) | Holds, waits for and asks run slot n on each platform: the lock address, the macOS port and its cap, the holder's answer and the check of an answer's shape. Waits by trying every slot each second, and asks a `mayTake` check before each round. Server locks use the same code (`tryServerLock`, `askServer`); what a server does with its lock belongs to [serve](../serve/03-modules.md). |
| Run files and the queue | [`runs.ts`](../../../src/runs.ts) | The run file: its fields, its writes and heartbeat, its removal, reading all of them as untrusted JSON, which runs are live, the queue order, how many waiters are ahead, the removal of old run files, and the check of `ATHANOR_OWNER`. Says whether a caller's process is still there. Prints nothing. |
| The run's machine steps | the run file, queue and `--max-wait` steps of `runInner`, `busyResult` and `warnOnOtherLimits` in [`index.ts`](../../../src/index.ts) | Starts the run file once the configuration is read, sets each phase, counts output, joins the queue, gives up at `--max-wait` with outcome `busy`, and warns about another run limit. The rest of `runInner`, the container and the result, belongs to [run](../run/03-modules.md). |
| Status and prune | `status` and `prune` in [`index.ts`](../../../src/index.ts) | `status` reads the run limit, asks each run slot, lists the slot containers and reads the run files, and starts nothing. `prune` removes old athanor image tags by their marks and keeps any a container uses. Neither runs the engine checks. The server parts of both, the server limit, locks and containers, belong to [serve](../serve/03-modules.md). |
| Docker engine checks | `prepareDocker`, `isLocal`, `shownValue` and the builder reading in [`docker.ts`](../../../src/docker.ts) | Reads the engine and builder as Docker does, refuses plain tcp and an engine or builder off this machine unless the machine configuration allows it, checks the engine answers, and pins what it checked. `serve` calls it with `localOnly`, which [serve](../serve/03-modules.md) owns. |
| Machine-wide Docker lists | `listSlotContainers`, `listAthanorImages` and `removeImage` in [`docker.ts`](../../../src/docker.ts) | Lists slot containers with their labels and whether they run, and lists and removes athanor images. `clearSlotContainer`, `readExit`, `removeContainer`, `firstLine` and `shown` belong to [run](../run/03-modules.md), the image calls to [snapshot](../snapshot/03-modules.md), and the server calls to [serve](../serve/03-modules.md). |
| CLI for the machine | `statusLines`, `runLines`, `span`, `printPrune`, and the reading of `--max-wait`, `ATHANOR_MAX_WAIT` and `ATHANOR_OWNER` in [`cli.ts`](../../../src/cli.ts) | Prints status and prune, with control characters from run files and labels shown as `?`, the macOS hint for a lock port held with no athanor answer, and the `NEXT:` lines. Reads the flag and the variables and hands them to the core. Argument parsing, the result line and the rest of the CLI belong to [run](../run/03-modules.md); the server lines in `statusLines` belong to [serve](../serve/03-modules.md). |

Files another part owns that this part relies on:

- `resolveRunLimit`, `resolveServerLimit` and the reading of `maxRuns`,
  `pruneDays`, `allowRemoteDocker` and `allowPlainTcp` in
  [`run-config.ts`](../../../src/run-config.ts) belong to
  [configuration](../configuration/03-modules.md).
- Where the state folder is, `.athanor` in the home folder or `ATHANOR_HOME`,
  is this part's. Its function, `stateFolder`, sits in
  [`image.ts`](../../../src/image.ts) beside `markUse`, which writes the image
  marks `prune` reads; that file belongs to [snapshot](../snapshot/03-modules.md).
- `makeScratch` and `clearStale` in [`git.ts`](../../../src/git.ts), which
  make and clear the per-run folders that share the `runs` folder with the run
  files, belong to [snapshot](../snapshot/03-modules.md).
- The container labels are written by
  [`container-settings.ts`](../../../src/container-settings.ts), which belongs
  to [run](../run/03-modules.md); this part decides which labels there are and
  reads them back.
- `EXIT.busy`, 75, sits in [`errors.ts`](../../../src/errors.ts) with the other
  exit codes.

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| A lock and local programs | Any program on this machine can connect to a held lock and read its one JSON line, hold a free lock, or answer in athanor's place. `status` shows what it is told and trusts none of it. | [Scope](../../threat-model.md#scope) (the machine) |
| The Windows slot pipe and the network | The same line (`slot`, `pid`, `started`, `repo`, `limit`, `run`, and for a server its name and port) to a user signed in elsewhere on the network, since the pipe does not refuse remote clients. | [What athanor exposes on the network](../../threat-model.md#what-athanor-exposes-on-the-network) · [Accepted threat classes](../../threat-model.md#accepted-threat-classes) |
| The macOS lock ports and containers | The same line, on 127.0.0.1 only, to a Mac engine's `serve` containers and image builds, which reach the host's loopback. They can neither hold nor block a lock; a test run has no network. | [What athanor exposes on the network](../../threat-model.md#what-athanor-exposes-on-the-network) · [Accepted threat classes](../../threat-model.md#accepted-threat-classes) |
| The state folder | Run files (worktree path, branch, owner label, arguments, phase, progress), image marks and the machine configuration, readable by whoever the folder's mode lets in. | [Scope](../../threat-model.md#scope) (the machine) |
| athanor and the Docker engine | Out: the labels on each test container (`athanor.slot`, `athanor.run`, `athanor.owner`, `athanor.repo`, `athanor.command`, `athanor.started`), never a path, branch or argument. In: `docker ps` and `docker images` lists for `status` and `prune`, and `docker rmi`. Whoever can use the engine can read and remove them. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| The engine check | `DOCKER_HOST`, `DOCKER_TLS_VERIFY`, `DOCKER_CONTEXT`, `BUILDX_BUILDER`, `docker context inspect`, `docker buildx inspect` and the two opt-outs, read from the machine configuration alone. It does not hold when an opt-out is set or a local address leads elsewhere. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| Machine and run | `runInner` creates the run file, joins the queue and holds the slot around the container run, in one process. | [`run` modules](../run/03-modules.md) |
| Machine and configuration | The run limit, `pruneDays` and the two opt-outs come from the machine configuration as configuration reads it. | [`configuration` modules](../configuration/03-modules.md) |
| Machine and serve | Server locks use the slot lock code under their own name and ports; `status` lists servers and their containers. | [`serve` modules](../serve/03-modules.md) |
