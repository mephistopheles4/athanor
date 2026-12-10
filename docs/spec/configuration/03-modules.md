# Configuration modules

The code defines runtime behaviour. The README's
[Set up a repo](../../../README.md#set-up-a-repo),
[An outside configuration](../../../README.md#an-outside-configuration) and
[Machine configuration](../../../README.md#machine-configuration) sections are
the user's reference for each key.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Key table and reading | [`run-config.ts`](../../../src/run-config.ts): `KEYS`, `readMachineConfig`, `loadConfiguration` and the repo and outside readers | Reads the machine file, the repo configuration (`athanor.json` or the `package.json` key) and an outside configuration, and refuses a missing, unparsable or doubled one. Says which repo file an outside configuration replaces. Leaves where the state folder is, and `ATHANOR_HOME`, to the machine part. |
| Value checks | [`run-config.ts`](../../../src/run-config.ts): `checkRepoValues`, `checkCommand`, `checkServer`, `baseNameProblem` | Checks every key's type and range, every command's and every server's shape, and a base name's spelling, whether or not that command or server runs. Leaves the rules for an `outputs` or `writable` path to `checkOutputs` in the run part's [`copy-out.ts`](../../../src/copy-out.ts), resolving a base to the snapshot part, and what a server does to the serve part. |
| Picking values | [`run-config.ts`](../../../src/run-config.ts): `resolveRunConfig`, `resolveServerConfig`, `resolveLimits`, `resolveRunLimit`, `resolveServerLimit` | Picks the command, its arguments, its base name, its outputs and each limit with its source, and holds each limit to its ceiling. Works out `maxRuns` (or `ATHANOR_MAX_RUNS`) and `maxServers` and refuses a value above 64 on macOS. Leaves what a limit does in a container to the run part's [`container-settings.ts`](../../../src/container-settings.ts) and the serve part's [`serve-settings.ts`](../../../src/serve-settings.ts), and how slots and locks are held to the machine part. |
| Build paths | [`run-config.ts`](../../../src/run-config.ts): `resolveBuild`, `SIDE_DOCKERFILE` | Places the Dockerfile, the context and each input on the repo side or the configuration side, and refuses a combination that can't work. |
| Path checks | [`paths.ts`](../../../src/paths.ts) | Checks a repo path, and a configuration-side path, to stay inside its folder after links, and the latter to lie in no `.git` entry and be of its kind. |
| Configuration-side files | the `sideFiles`, `sideEntry` and `taken` parts of `buildContext` in [`git.ts`](../../../src/git.ts) | Lists a configuration-side context's files, reads each one's bytes into the run's object folder with no filter and mode `100644`, and refuses a path already taken in the tree. The rest of `buildContext`, the archive step and the image tag belong to the snapshot part. |
| Flags and variables | [`cli.ts`](../../../src/cli.ts): `parseArgs` for `--config`, the command name and `--`; `outsideConfig` | Reads `--config` or `ATHANOR_CONFIG` on `run` and `serve`, refuses a flag value that is missing, empty or starts with `-`, splits the words after `--` into a whole command or a named command's arguments, and words the memory line for an outside configuration. The other flags belong to the run, serve and machine parts. |
| Entry points | the configuration steps of `run` in [`index.ts`](../../../src/index.ts) and of `serve` in [`serve.ts`](../../../src/serve.ts) | Read the machine file and the configuration first, print the source line through the progress callback, and put `config` in the run's result and serve's `serving` event. Everything after belongs to the run and serve parts. |

Other parts' files that this part leans on: `stateFolder` in
[`image.ts`](../../../src/image.ts) and `MAC_MOST_LOCKS` in
[`slots.ts`](../../../src/slots.ts) are the
[machine part's](../machine/03-modules.md); `showName` and `checkOutputs` in
`copy-out.ts` are the [run part's](../run/03-modules.md); `git.ts` beyond the
configuration-side files is the [snapshot part's](../snapshot/03-modules.md);
`servers` once checked is the [serve part's](../serve/03-modules.md).

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| Configuration files and athanor | The repo configuration at the repo root, the machine file in the state folder, and an outside configuration anywhere the user names. All are on the owner's machine, read as JSON. Whoever sets the environment chooses `ATHANOR_HOME` and `ATHANOR_CONFIG`. | [Scope](../../threat-model.md#scope) |
| A repo configuration and the machine's keys | A repo, or an outside configuration, can set only the repo keys. It cannot set the ceilings, the copy-out cap, `allowPlainTcp` or `allowRemoteDocker`, so it cannot open a plain tcp or remote engine for itself. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| Configured paths and the image build | A repo configuration sends the build tracked files under `context` and its listed `inputs`, inside the repo. A configuration-side path sends any regular file under the configuration folder but `.git` entries, to a build that has the network. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [Scope](../../threat-model.md#scope) |
| Command arguments and the engine | The words after `--` go to the test container's command line, and so to the engine's record of the container. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| Configuration and the test container | Only what the run part derives from the run configuration: the command, the limits and the time limit. No `docker run` option or variable comes from an outside configuration, and `ATHANOR_CONFIG` never reaches the container. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [`run` modules](../run/03-modules.md) |
| Messages and the caller | Refusals name the file and key; the machine file by its full path, which holds the account name; an outside configuration by the path as given, and by its absolute path in `--json`. They go wherever the caller sends athanor's output. | [Scope](../../threat-model.md#scope) · [README](../../../README.md#what-athanor-doesnt-protect-you-from) |
| Configuration and the snapshot | A command's `base`, or `--base`, passes a checked name to the snapshot part, which resolves and carries it. | [`snapshot` modules](../snapshot/03-modules.md) |
