# Snapshot modules

The code defines what the snapshot does. The threat model's
[engine boundary](../../threat-model.md#the-docker-engine-and-builder) records
what reaches an engine, and its [Scope](../../threat-model.md#scope) records
what stays the machine's.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Repo and scratch folder | [`git.ts`](../../../src/git.ts): `repoRoot`, `makeScratch`, `clearStale` | Finds the repo root, and refuses a folder outside a repo, a repo with no commit and one with unmerged paths. Makes the per-run folder with its object folder, alternates file, index copies, empty file and archive folder, and the three git environments. Removes per-run folders older than 24 hours at each `run` or `serve` start and at `prune`. [Serve](../serve/03-modules.md) uses the same scratch folder for its build. The state folder's other contents belong to [machine](../machine/03-modules.md). |
| Snapshot | [`git.ts`](../../../src/git.ts): `snapshot` | Records the work as a `stash create` commit, HEAD, or with `--untracked` a tree, and counts the untracked files it left out. Leaves when it runs, and the progress line, to the core below. |
| Build context and tag | [`git.ts`](../../../src/git.ts): `buildContext`, `sideFiles`, `sideEntry`, `taken` | Makes the build context's tree from the tracked files under `context` and each `inputs` file, wraps it in a fixed commit and computes the tag. Refuses an input git doesn't track, an input that is a folder, a path already taken and a Dockerfile not tracked under the context. Takes an outside configuration's files into the tree, read once with no filter and given mode `100644`; which paths those are, and their checks, belong to [configuration](../configuration/03-modules.md). |
| Configured paths | [`paths.ts`](../../../src/paths.ts) | Checks that a configured path stays inside the repo, or the configuration folder, after links, and returns it in the spelling git has. [Configuration](../configuration/03-modules.md) calls these as it reads the configuration and owns the messages' keys. |
| Archive step | [`git.ts`](../../../src/git.ts): `tarStream`, and the archive folder in `makeScratch` | Turns a commit or tree into a tar stream in athanor's own git folder, with no content filter and the pins of the [archive pattern](02-design-patterns.md#one-archive-step-in-a-folder-of-athanors-own). Leaves where the stream goes to the image build and to [run](../run/03-modules.md)'s container run. |
| Named base | [`git.ts`](../../../src/git.ts): `resolveBase`, `packBase` | Resolves the base to one full ref, refuses a base that can't be carried, finds the merge bases and writes the four carried files. The base name's syntax check is in [`run-config.ts`](../../../src/run-config.ts) (`baseNameProblem`), which [configuration](../configuration/03-modules.md) owns. The base boot scripts in [`container-settings.ts`](../../../src/container-settings.ts), and removing the four files once streamed in [`container-run.ts`](../../../src/container-run.ts), belong to [run](../run/03-modules.md). |
| Image | [`image.ts`](../../../src/image.ts) | Finds the image by its tag, or builds it with `docker build -` from the build context's stream, and checks the engine holds it after. Writes the image's last-use mark. `stateFolder` lives here too. [Serve](../serve/03-modules.md) uses the same build; `prune`, which reads the marks, belongs to [machine](../machine/03-modules.md). |
| Order of the steps | [`index.ts`](../../../src/index.ts): the image, snapshot, base and pack steps of `runInner` | Settles the image, takes the snapshot, resolves the base before the wait, settles the image again and builds the pack after it, and puts `image`, `snapshot`, `untrackedLeftOut` and `base` in the result. The wait, the container and the rest of the result belong to [run](../run/03-modules.md); the run file and its phases to [machine](../machine/03-modules.md). |

[`git.ts`](../../../src/git.ts) also holds `branchOf`, the branch name the run
file shows, which [machine](../machine/03-modules.md) uses. Starting git and
docker by name, with an argument array and no shell, is
[`proc.ts`](../../../src/proc.ts), which this part only calls.

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| The repo and the snapshot's git calls | Reads of the repo's index, objects, refs, attributes and working tree, with the host's git configuration and `GIT_*` variables. Writes go to the scratch folder, but a host clean filter can write in the repo's git folder. Whoever runs athanor in the repo. | [Scope](../../threat-model.md#scope) (the machine's) |
| The scratch folder in the state folder | Index copies, the run's objects, the archive folder and, with a base, the pack of its history, readable as the state folder's mode allows. Removed at the run's end, or at the next run or `prune` after a hard kill. | [Scope](../../threat-model.md#scope) (the machine's) |
| The build context to the image build | One tar stream on `docker build -`'s input: the hashed set and nothing else, and for an outside configuration any file in a configuration-side context. The engine's or builder's operator sees it, and the build runs the repo's Dockerfile with the network. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| The snapshot to the test container | One tar stream on the container's input: tracked files with their uncommitted edits, with `--untracked` untracked non-ignored files, and with a base the history from the merge base onward. The engine's operator sees it. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| The configuration folder to the build context | Every regular file of a configuration-side context but `.git` entries, and each configuration-side file named. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) · [`configuration` modules](../configuration/03-modules.md) |
| The snapshot and the run | The snapshot's id, the four carried files and the repo's object format, handed to the container run. | [`run` modules](../run/03-modules.md) |
