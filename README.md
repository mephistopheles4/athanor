![athanor: parallel tests queue for agentic swarms](docs/brand/athanor-social.png)

# athanor

**Parallel tests queue for agentic swarms.**

Run many coding-agent sessions on one machine, and let athanor queue their
test runs: each one tests the session's current work in a fresh Linux
container, at most N at a time, in the order they asked.

When every session runs its tests on the host, two suites can collide on a
port or a file, and several at once can use up the machine. With athanor, each session stays on
the host and only the test run goes into a container. Two suites can't break
each other through the file system or ports, and the machine stays usable.

You don't have to commit first. A run tests your tracked files as they are in
the working tree, staged or not, and never changes your working tree, index,
refs or stash list.

Why not just `docker run`? For one session, that works. With several,
athanor caps the runs on the machine and queues the rest in arrival order,
telling each waiting run its place. It snapshots your uncommitted work with
git, so you don't commit or copy files by hand. And it never changes your
working tree, index, refs or stash list, so a test leaves nothing behind in
them.

athanor is for repos you trust to build. It is a queue for test runs, not a
sandbox: the image build and the test run both have network access.
[What athanor doesn't protect you from](#what-athanor-doesnt-protect-you-from)
has the whole list.

- Start here: [How a run works](#how-a-run-works), [Quick start](#quick-start), [Make your agents use it](#make-your-agents-use-it), [Use](#use)
- Configure: [Set up a repo](#set-up-a-repo), [An outside configuration](#an-outside-configuration), [Serving a dev server](#serving-a-dev-server), [Machine configuration](#machine-configuration)
- Before you rely on it: [Platforms and the Docker engine](#platforms-and-the-docker-engine), [Release candidates](#release-candidates), [Disk](#disk), [Proxy settings](#proxy-settings), [Secrets](#secrets), [What athanor doesn't protect you from](#what-athanor-doesnt-protect-you-from)

https://github.com/user-attachments/assets/14b7ccfe-a243-4167-bb37-1999057605d7

## How a run works

<p align="center">
  <img src="docs/images/parallel-runs.svg" width="100%" alt="Sessions A and B each send a snapshot of their work, take one of two run slots and test at the same time in fresh containers with their own ports and no host folders, each getting its own exit code back. A third session runs at once only with maxRuns set to 3, and a fourth waits for a free slot. Every container starts from one test image, built once from the Dockerfile.">
</p>

The film above tells the same story in a minute. Its voiceover script, which is
also its transcript (cues in
[parallel-runs.vtt](docs/brand/film/parallel-runs.vtt)):

> Four agent sessions on one machine start their tests at once. The machine
> maxes out, and three runs fail: a port clash, a locked file, and one out of
> memory. Now the same four, through athanor. A and B each hand over a
> snapshot of their work, uncommitted edits included, and take the two slots.
> Each test runs in a fresh container. C and D wait, and each knows its place
> in the queue. A passes, and C moves in. B passes, and D moves in. All four
> get their own result back, and all four pass. Two slots is only the
> default: raise it to run more at once, or set it to one for a single queue.
> athanor. A steady furnace for your tests.

Each session keeps working on the host, and only its test run goes into a
container. Two runs go at once by default. Raise `maxRuns` in the
[machine configuration](#machine-configuration), or set `ATHANOR_MAX_RUNS`, to
allow more, and a run beyond the limit waits for a free slot.

<details>
<summary><strong>One run, step by step</strong></summary>

```mermaid
sequenceDiagram
    autonumber
    actor You as You or your agent
    participant A as athanor
    participant L as Run slots, N per machine
    participant D as Docker engine on this machine
    participant C as Test container

    You->>A: athanor run
    A->>D: Find the test image by its tag, or build it from your Dockerfile
    Note right of D: The image build and the test run have the network
    A->>A: Snapshot the tracked files as they are now, with git, in a folder of its own
    A->>L: Wait for a free slot
    L-->>A: Slot n is yours
    A->>D: docker run with --network bridge, --cap-drop ALL plus six back, and the limits
    D->>C: Start a fresh container
    A->>C: Pipe the snapshot in as a tar stream from git archive
    C->>C: Unpack it into $HOME/work and run your command
    C-->>A: The command's exit code
    A->>D: Copy out any --output files, then remove the container
    A->>L: Release the slot
    A-->>You: The test's exit code, or one of athanor's own
```

</details>

Every `athanor run` goes through the same six steps:

| Step | What athanor does | What to know |
| --- | --- | --- |
| 1. Image | Finds the test image, or builds it from your Dockerfile. | The image's tag comes from the files in the build context, so the same files give the same image in every clone and worktree. The build has network access. |
| 2. Snapshot | Takes your work as git sees it: the tracked files, staged or not. | It leaves untracked files out and tells you how many. `--untracked` includes the ones git doesn't ignore, and `--ignored <path>` a file or folder git ignores. |
| 3. Slot | Waits for one of the machine's N slots, in the order the waiting runs arrived. | N is 2 unless you set it. `athanor status` shows who holds the slots and who waits; see [Who holds a slot](#who-holds-a-slot). If a prune removed the image during the wait, athanor builds it again. |
| 4. Container | Starts a fresh container from the image and pipes the snapshot in. | The container has network access and its own ports. The snapshot is unpacked in `$HOME/work`. |
| 5. Test | Runs your command in that folder. | It gets 2g of memory and 30 minutes unless you configure them. |
| 6. Result | Exits with the test's exit code and removes the container. | A few codes are athanor's own: see [Exit codes](#exit-codes). |

For a dev server you want to open in a browser while you edit, there is
`athanor serve`: see [Serving a dev server](#serving-a-dev-server).

## Quick start

### Try it on a Node repo

You need Node 24 or later, git 2.32 or later and a running Docker engine.
From the root of a Node repo that has a `package-lock.json` and an `npm test`
script, paste this into a bash shell (Git Bash on Windows):

```bash
npm install --save-dev @mephistopheles4/athanor
mkdir -p test/container
cat > test/container/Dockerfile <<'DOCKERFILE'
FROM node:24-alpine
USER node
WORKDIR /home/node/work
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci
DOCKERFILE
cat > athanor.json <<'JSON'
{
  "dockerfile": "test/container/Dockerfile",
  "inputs": ["package.json", "package-lock.json"],
  "commands": { "test": ["npm", "test"] }
}
JSON
git add test/container/Dockerfile athanor.json package.json package-lock.json
npx athanor run
```

The first run builds the test image, which takes a minute or two. Later runs
reuse it and start in seconds. The steps below explain each part.

### Step by step

1. **Prerequisites.** Node 24 or later, git 2.32 or later, and a Docker engine
   (Docker Desktop on Windows and macOS).
   [Platforms and the Docker engine](#platforms-and-the-docker-engine) has the
   platforms athanor is tested on and the rules for an engine on another
   machine.
2. **Install.**

   ```bash
   npm install --save-dev @mephistopheles4/athanor
   ```

   The command is `athanor`.
3. **Write a Dockerfile for the test image.** Give it a folder of its own, such
   as `test/container/`: every tracked file in that folder goes into the build
   and keys the image. The Dockerfile installs what the tests need, and the
   repo's files arrive later, in the snapshot. For a Node repo:

   ```dockerfile
   FROM node:24-alpine
   USER node
   WORKDIR /home/node/work
   COPY --chown=node:node package.json package-lock.json ./
   RUN npm ci
   ```

4. **Add `athanor.json` at the repo root.** `inputs` lists the files outside
   the Dockerfile's folder that the build needs.

   ```json
   {
     "dockerfile": "test/container/Dockerfile",
     "inputs": ["package.json", "package-lock.json"],
     "commands": { "test": ["npm", "test"] }
   }
   ```

5. **Run.** Add the Dockerfile to git first, since the build takes only
   tracked files. `git add` is enough.

   ```bash
   athanor run
   ```

   The first run builds the image and says so, and later runs reuse it.
   `athanor run` exits with your test command's exit code.

athanor tests itself this way: its own [athanor.json](athanor.json) and
[test/container/Dockerfile](test/container/Dockerfile) are a working example.

## Make your agents use it

Coding agents run whatever test command they find. Add these lines to the
repo's `AGENTS.md` or `CLAUDE.md` so they go through athanor:

```markdown
## Running the tests

Run the tests with `npx athanor run`, never with `npm test` on the host.
athanor tests your current work, uncommitted edits included, in a fresh
container, and waits its turn when other sessions are testing.
Add `--untracked` to include new files you haven't added to git yet.
If athanor itself refuses or fails, it prints a `NEXT:` line on stderr:
do what it says.
```

Set `ATHANOR_OWNER` to a session's name, as in
`ATHANOR_OWNER=build-7 npx athanor run`, and `athanor status` shows which
session holds each slot.

## Use

```bash
athanor run                 # run the "test" command
athanor run fast            # run another named command
athanor run --untracked     # include untracked, non-ignored files
athanor run --ignored config/dev.local   # include a file or folder git ignores
athanor run -- node --test test/one.test.mjs
athanor run mutation -- --mutate src/a.ts   # arguments for a command that sets "args": true
athanor run mutation --output <your profile>/athanor-reports/mutation-1
athanor run check --base origin/main   # carry a base for a check that compares with it
athanor status              # who holds the slots, who waits, which containers exist
ATHANOR_OWNER=build-7 athanor run --max-wait 8 check   # name the caller; give up after 8 minutes without a slot
athanor prune --dry-run     # list images unused for 30 days
athanor prune --days 7
athanor serve dev           # run a server from "servers"; see "Serving a dev server"
athanor --help              # list the commands; athanor run --help lists one command's options
```

Every command takes `--json`. With `run`, `status` and `prune`, stdout then
holds exactly one JSON object, and everything else goes to stderr. `serve`
writes one JSON line for each event (see
[Serving a dev server](#serving-a-dev-server)). With a base, the run's result has a `base`
field: the full ref name (`ref`), its tip (`tip`) and the merge base
(`mergeBase`), as full ids.

When athanor itself refuses or fails (exit 125), stderr says what happened on
an `athanor:` line, then what to do instead on a `NEXT:` line:

```text
athanor: unknown flag "--bogus" for athanor run.
NEXT: Use one of its flags: --json, --untracked, --ignored, --output, --base, --config, --max-wait, --docker-option.
```

With `--json`, the result, with `outcome` `error`, carries both, as `message`
and `next`.

After a command name, everything after `--` is an argument for that command,
passed as literal words, `--json` included; with no name, `--` starts a whole
command, as `athanor run -- <cmd…>`. For Stryker, scope a run with
`-- --mutate src/a.ts`: a bare path would be read as its config file. Don't
pass secrets as arguments.

A run tests your tracked files as they are in the working tree, staged or
not (a file added with `git add -N` counts), and tells you how many untracked
files it left out. The tracked files are the ones in git's index, so a file you
took out with `git rm --cached` is untracked, or ignored if git ignores it,
before you commit that too. With a base, the commits that go along can hold it:
see [Secrets](#secrets). A run never changes your working tree, index, refs or
stash list; it writes outside the state folder only into an `--output` folder.

To test a file git ignores, name it with `--ignored <path>`, once for each file
or folder. The path is taken from the current folder, and a folder goes whole,
with its content now. The test code can read it and send it out: see
[Secrets](#secrets). `--ignored` adds nothing to the image build. athanor
refuses a path that doesn't exist, is outside the repo or has no file to send,
and a folder that holds another git repository or a submodule, whose files git
would leave out. A symbolic link goes as a link, without what it points at. On
Windows a folder junction is followed, even to a place outside the repo.

<details>
<summary><strong>Copying outputs out with <code>--output</code></strong></summary>

`--output <dir>` copies the command's `outputs` out of the stopped container
into `<dir>`, a folder athanor makes and that must not exist yet. It copies
after a test that passed, failed or met the memory limit (the outcome
stays `memory`, exit 137, and a report cut off by the kill may be partly
written), and not after a timeout, an interrupt or an error. In the example, `<your profile>` is `$HOME` on Linux and
macOS and `%USERPROFILE%` on Windows, and `athanor-reports` must exist already; athanor
makes only the last folder:

- Pick a parent under your user profile and outside any folder a sync client
  mirrors. On Windows the folder inherits its parent's access rules. On Linux
  and macOS your umask sets its mode, which often lets other accounts read it:
  pick a parent only you can open, or run with a umask of 077.
- A folder inside the repo shows up as untracked files, so add it to
  `.gitignore`.
- A folder is complete only when the run's result reports `outputs`: a run
  killed hard in the middle of a copy can leave a partial folder. With
  `--json`, the result's `outputs` field reports the copy: `dir`, `files`,
  `bytes`, `skipped` (devices and the links it did not copy) and `missing`
  (declared paths the container did not have). A line on stderr names each
  missing path too.

athanor copies regular files and folders under each output's declared path,
checks every name it writes, and refuses the whole copy on a bad one. A hard
link to a file in the same output is copied as a file, and counts as one; other
links, devices and FIFOs are skipped. File modes and times are not kept.

A copy holds at most `maxOutputMegabytes` of file content and 100 000 files,
folders and skipped entries, and takes at most 10 minutes. A copy that fails
ends the run with exit 125 and the test's own exit in `testExitCode`; after a
memory run, `testExitCode` is athanor's 137, not the test's, and
`containerExitCode` holds the container's own exit.

</details>

<details>
<summary><strong>How your files reach the container: line endings, git filters and Git LFS</strong></summary>

The files reach the container and the image build as committed:

- **Pinned.** athanor pins their line endings and file modes, leaves out your
  global git attributes file, and applies your repo's own `.gitattributes`
  settings for `text`, `eol`, `ident` and `working-tree-encoding`.
- **No content filters.** The step that packs them into a tar stream
  (`git archive`) runs no git content filter, so a Git LFS file arrives as its
  pointer file.
- **Your git settings still count.** That step reads your git configuration
  and `GIT_*` variables (never `GIT_COMMON_DIR` or `GIT_WORK_TREE`), so a
  setting there, or a system attributes file, can change the files.
- **Clean filters see uncommitted work.** Like the packing step, the git calls
  that record uncommitted work use your git configuration and `GIT_*`
  variables, clean filters included (ADR 0042). With Git LFS, its clean filter
  can copy uncommitted files, and those `--untracked` or `--ignored` adds, into the
  repo's `.git/lfs` folder, where they stay.

</details>

### Who holds a slot

Every run keeps a **run file** in the state folder's `runs` folder while it
lives, and removes it when it ends. `athanor status` reads them all and shows,
for each run, who owns it, what it runs, its phase, and how far it has got:

```text
athanor: slot 1: build-7 (worktree w1, branch fix/x), check (node scripts/check-source.mjs), running 4m 12s of 15m, 412 lines, last output 3s ago, since 2026-12-10T01:02:03.000Z (as the run reports).
athanor: waiting 1: build-9 (worktree w2, branch main), fast (node test/run.mjs fast), waiting since 2026-12-10T01:05:40.000Z, 1m 2s (as the run reports).
athanor: run pid 4412: worktree w3, branch spec/y, types (sh -c …), building the test image since 2026-12-10T01:06:00.000Z (as the run reports).
```

- **Owner.** Set `ATHANOR_OWNER` to name the caller, such as an agent
  session's name: at most 64 letters, digits, spaces and `. _ - : @ / +`.
  Without it, a run is named by its worktree folder and branch.
- **The queue.** Waiting runs take slots in the order they arrived, and
  `status` shows each one's place. A waiting run also prints its place each
  time it changes, and a still-waiting line each minute. A waiter that stops
  (killed, or its machine asleep) is passed over within 15 seconds. An older athanor on the
  same machine doesn't join the queue, so update every caller together.
- **A caller's own time limit.** An agent harness may end a command after a
  set time, such as 10 minutes, and that time counts the wait for a slot.
  `--max-wait <minutes>`, or `ATHANOR_MAX_WAIT`, makes a run give up waiting
  after that long: it starts nothing and exits 75 with outcome `busy`. Give a
  wait shorter than the caller's limit minus the test's own time, or run
  athanor in the background.
- **Labels.** A run's container carries `athanor.run`, `athanor.owner` (when
  set), `athanor.repo` (the folder name), `athanor.command` (a named
  command's name) and `athanor.started`, so `docker ps` and a container left
  behind say whose it is. Paths, branches and arguments stay in the run file.
- **Leftovers.** A container on a free slot is listed with its labels and a
  `NEXT:` line to remove it. A run file whose run stopped writing it is listed
  as `ended without cleaning up`, and the next run removes it after 10
  minutes. A run whose caller has ended is flagged, with its pid to stop;
  athanor stops nothing itself.

`status --json` holds the same: a `runs` array, a `run` id on each slot, and
the labels and `running` on each container.

### Exit codes

| Code | Meaning |
| --- | --- |
| the test's own | the test command ran and exited with it |
| 75 | with outcome `busy`, no run slot came free within `--max-wait` or `ATHANOR_MAX_WAIT`; nothing ran |
| 124 | the time limit ended the run |
| 125 | athanor could not run the test: configuration, build, Docker, snapshot or environment; or the test ran but its outputs could not be copied (`testExitCode`: the test's exit, or athanor's 137 after a memory run) |
| 130 | an interrupt ended the run |
| 137 | with outcome `memory`, the memory limit killed a process in the container: the test itself, or another process before the test exited |

The JSON `outcome` field (`pass`, `fail`, `timeout`, `memory`,
`interrupted`, `error`, `busy`) tells a test's own 75, 124, 125 or 130 apart
from athanor's.

Docker reports a memory kill for the whole container, not for one process,
so any kill during the run makes the outcome `memory`. The JSON
`containerExitCode` field, set only then, is the container's own exit: 137
when the test itself was killed, or exited 137 on its own, and otherwise the
test's exit after another process, such as a worker, was killed. In that case the
line athanor prints at the end of the run says so, and the test's result may
be incomplete.

## Set up a repo

Put the repo configuration in one of two places: an `athanor.json` file at the
repo root, or an `athanor` key in the `package.json` at the repo root. Use one,
never both: a run that finds both exits 125 and says to keep one.

As the `athanor` key in `package.json`:

```json
{
  "athanor": {
    "dockerfile": "test/Dockerfile",
    "context": "test",
    "inputs": ["package-lock.json"],
    "commands": { "test": ["npm", "test"], "fast": ["node", "test/run.mjs", "fast"] },
    "memory": "2g",
    "timeoutMinutes": 30
  }
}
```

The same object works as `athanor.json`, at the top level of the file with no
`athanor` wrapper, for a repo that has no `package.json` or does not want one:

```json
{
  "dockerfile": "test/Dockerfile",
  "commands": { "test": ["npm", "test"] }
}
```

Save `athanor.json` as UTF-8 without a byte-order mark. PowerShell 5.1's `>`
writes UTF-16, which athanor rejects as invalid JSON. Whichever
file you use must be a regular file inside the repo, not a link to a place
outside it. athanor does not check that the file is a regular one, so a named
pipe in its place makes the run wait: stop it and put a file there.

- `dockerfile` (required) and `context` (default: the Dockerfile's folder)
  are repo-relative paths. Every tracked file under `context` keys the image,
  so keep it small.
- `inputs` lists files outside `context` that the build needs. Each must be
  tracked by git, and keeps its repo-relative path under the context root.
- `commands` maps names to argument arrays, or to objects (below). A string is
  an error.
- `memory` (`512m`, `2g`), `cpus` and `timeoutMinutes` default to the machine
  configuration. If that does not set them, `memory` is 2g and `timeoutMinutes`
  is 30. `cpus` has no default: with no `cpus` in either file (and no `maxCpus`),
  the container gets no CPU limit and may use every CPU the engine has.
- `processes` is the most processes, threads included, the container may
  hold: a whole number from 16 to 4194304. It defaults to the machine
  configuration's, else the smaller of 1024 and `maxProcesses`, and is held to
  `maxProcesses`. athanor 0.1.1 and older do not know it, and refuse a
  configuration that sets it with an unknown-key error.

The image must have `sh` and `tar`, and its user must be able to write
`$HOME/work`. An `ENTRYPOINT`, if any, must run the arguments it is given.

<details>
<summary><strong>A command with its own limits, arguments and outputs</strong></summary>

A command can be an object, to give it limits, arguments or outputs of its own:

```json
"commands": {
  "test": ["npm", "test"],
  "mutation": {
    "argv": ["npx", "stryker", "run"],
    "args": true,
    "outputs": ["reports/mutation"],
    "timeoutMinutes": 90, "cpus": 4, "memory": "4g", "processes": 2048
  }
}
```

`argv` is required. `args` (default `false`) lets `athanor run mutation -- …`
add arguments. `outputs` lists paths to copy out (see Use), relative to the
work folder: `$HOME/work` in the container, where the snapshot is unpacked, so
a repo-relative path. `memory`, `cpus`, `timeoutMinutes` and `processes` take the
command's own value first, then the repo's top level, then the machine
configuration, then the default. The machine's `max*` ceilings hold for a
command's own value.

</details>

<details>
<summary><strong>A command that compares your branch with a base</strong></summary>

A command can also carry a base, for a check that compares the branch with
it, such as a version-bump rule:

```json
"check": { "argv": ["node", "scripts/check.mjs"], "base": "origin/main" }
```

With a base, the snapshot also carries the history from the merge base of the
base and your HEAD onward, on both sides. Inside the container `origin/main`
points at the base's tip, and HEAD sits on a branch named `athanor`: a commit
of the snapshot on top of your HEAD commit when your working tree differs from
it, and your HEAD commit itself on a clean tree. `git merge-base origin/main HEAD` and `git show
<merge-base>:<path>` answer as they do on the host. HEAD inside is the
snapshot, so a check that compares HEAD with the base also counts your
uncommitted edits (and the files `--untracked` or `--ignored` adds), which the same
check run on the host, reading only commits, would not.

- A command's `base` may name only a remote-tracking branch or a tag.
  `athanor run --base <name>` sets the base for one run, a local branch
  included, and overrides the command's.
- Name the base directly. A name that goes through a symbolic ref, such as
  `origin` for `origin/HEAD`, is refused, since only the branch it points at
  would exist inside; name that branch, such as `origin/main`. A name in
  capitals, such as `HEAD`, is read as git's own pseudo ref: name such a tag
  or branch in full, such as `refs/tags/RELEASE`.
- The base is only as fresh as your last `git fetch`: athanor never fetches.
- A shallow or partial clone is refused, since part of the history may be
  missing, and so is a snapshot that holds a path named `.athanor-base`.
- Replace refs and grafts change what git reads on your machine and are not
  carried, so in a repo that has them the history inside the container can be
  missing commits, and your command's git calls can then fail. Remove them, or
  run without a base.
- The image needs git for a run with a base, 2.29 or later for a sha256 repo.
- athanor 0.2.0 is the first release that takes `base` and `--base`. A repo
  that adopts the key needs 0.2.0 or later: an older athanor refuses the
  unknown key.

</details>

<details>
<summary><strong>Sizing a mutation run, and reading the engine's process limit</strong></summary>

A mutation run's memory and processes grow with its runners: in one measured
Stryker run, about 1.3 GiB of memory and about 65 processes per runner at peak.
Give that command its own `memory` and `processes`, and raise `maxMemory` and
`maxProcesses` on the machine to fit. Keep `maxProcesses` times the largest run
limit any caller uses (`maxRuns`, or `ATHANOR_MAX_RUNS` where set), plus what
the engine's other containers use, well below the engine's process limit. That
limit is the kernel's process and thread limit as a container on that engine
sees it: `cat /proc/sys/kernel/pid_max /proc/sys/kernel/threads-max` in any
container prints both. A run that hits its process limit shows "Resource
temporarily unavailable", a failed thread or process start, or a native crash
early in the run; raise `processes` for that command.

</details>

<details>
<summary><strong>Chromium, Chrome and Linux capabilities in the test container</strong></summary>

Start Chromium or Chrome in the container with `--no-sandbox`, or your repo's
own equivalent such as a wrapper script that adds it. Docker's default seccomp
profile, which athanor leaves in place, stops the browser starting its own
sandbox, so without the flag it fails with "No usable sandbox!" (or, run as
root, "Running as root without --no-sandbox is not supported"); Puppeteer
reports either as a failed launch. The browser then runs without a sandbox.

A test keeps six Linux capabilities (`CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `KILL`,
`SETUID` and `SETGID`) and loses the other eight of Docker's defaults. A test
that needs one of the eight, such as `MKNOD` or `NET_RAW`, fails with a
permission error. Give it back with a [Docker option](#docker-options), such as
`--cap-add=NET_RAW`.

</details>

## An outside configuration

For a repo you can't or won't add athanor's configuration to, put it in a file
of your own and name that file:

```bash
athanor run --config ../athanor-site.json test
athanor serve dev --config ../athanor-site.json
```

`ATHANOR_CONFIG` names it too. The flag wins over the variable, and an empty
variable counts as unset. A relative path starts at the current folder. `status`
and `prune` don't take the flag.

The file holds one JSON object with the keys of a repo configuration, and the
machine configuration limits it the same way. It may sit anywhere, inside the
repo included, and needs no git. It is used instead of the repo's own
configuration, which is not merged with it. Every run says so on stderr, such as
`athanor: using the configuration from ATHANOR_CONFIG, not the repo's athanor.json.`

<details>
<summary><strong>Paths on the configuration side</strong></summary>

In an outside configuration, `dockerfile`, `context` and each `inputs` entry is
either a repo-relative string, as above, or `{ "config": "<path>" }`: a path
under the folder that holds the configuration file. That folder is the
**configuration folder**, and a path in it is on the **configuration side**.

```json
{
  "dockerfile": { "config": "image/Dockerfile" },
  "context": ".",
  "inputs": [{ "config": "image/apt-packages.txt" }],
  "commands": { "test": ["npm", "test"] }
}
```

| `dockerfile` | `context` | The build context |
| --- | --- | --- |
| string | string or absent | The repo's tracked files, as above |
| `config` | absent | Every file in the Dockerfile's folder, on the configuration side |
| `config` | `config` | Every file in the `context` folder, which must hold the Dockerfile |
| `config` | string | The repo's tracked files under it, plus the Dockerfile at `.athanor-dockerfile` |
| string | `config` | Refused |

- A context on the configuration side takes **every file** under its folder,
  ignored or untracked ones included, but nothing named `.git`. Give it a folder
  of its own.
- Keep secrets out of configuration-side files. What the Dockerfile copies stays
  in the image and the build cache, and the tested repo's code can read what is
  in the image when tests or a server run.
- A path may not leave the configuration folder, through a link or otherwise, and
  a configuration folder inside `.git` takes no `config` path. A link inside such a context, or any entry that is not a file or a folder, is
  refused.
- athanor sends these files without git filters, each as a plain file (mode
  `100644`, so not executable). Their content keys the image as the repo's does.
- An input from the configuration side keeps its path relative to that folder. A
  path already taken in the build context is refused.
- With `--json`, the run's result, and serve's `serving` line, have a `config`
  field: `file` (the absolute path), `from` (`flag` or `environment`) and, when
  the repo has a configuration of its own, `replaced` (`athanor.json` or
  `package.json`).

</details>

## Serving a dev server

`athanor run` tests a snapshot. `athanor serve` is for a dev
server you want to open in a browser while you edit: it runs a server from
your repo's `servers` in a container that sees your working tree live and
publishes one port on 127.0.0.1.

```json
"servers": {
  "dev": {
    "argv": ["env", "CHOKIDAR_USEPOLLING=1", "pnpm", "dev", "--host", "0.0.0.0"],
    "port": 4321,
    "writable": ["node_modules", "packages/site/node_modules", "packages/site/.astro"],
    "memory": "4g"
  }
}
```

```bash
athanor serve dev               # a free port on 127.0.0.1; the URL is printed
athanor serve dev --port 5000   # host port 5000
athanor serve dev --json
```

`servers` sits beside `commands`, in `athanor.json` or under `package.json`'s
`athanor` key. Each server has:

- `argv`: the command, a non-empty array of strings, as a command's.
- `port`: the port the server listens on in the container, 1 to 65535.
  Required.
- `writable`: optional, repo-relative folders the server may write (see
  below). Each path is inside the repo, with forward slashes, no `..`, no
  comma, no repeats, and none inside another.
- `memory`, `cpus` and `processes`: optional limits, checked against the
  machine ceilings as a command's are. The repo-level values apply to a server
  that sets none.
- `dockerOptions`: optional, [Docker options](#docker-options) for this server.

No other key is allowed in a server: `timeoutMinutes`, `args`, `outputs` and
`base` are refused. A name can't be both a command and a server.
`athanor run dev` never reads `servers`; if `dev` is only a server, it says so.

What the container gets:

- **The whole working tree, read-only, at the image's `WORKDIR`.** That is
  every file in the folder, untracked and gitignored files and `.git`
  included, as it is now: an edit on the host shows in the next read. Set
  `WORKDIR` in the Dockerfile to the folder where it installs the repo's
  dependencies. The server can't write the tree, and athanor never does.
- **A fresh volume for each `writable` folder.** The folder holds the image's
  content, not the host's, and is new on every start. It must exist on the
  host as a folder (athanor never creates it; `mkdir` it), and
  the image must have it as a folder the image's user can write: add
  `RUN mkdir -p <path>` after `USER` and `WORKDIR`, or `COPY --chown`; a folder
  an earlier line made as root needs that line moved after `USER`, or a
  `chown`. `serve` checks both before it starts the container and says which
  path and what to do.
- **A network, with outbound access.** The container is on Docker's default
  bridge network. The server must listen on `0.0.0.0` inside the container
  (for Astro and Vite, `--host 0.0.0.0`), or the published port can't reach it.
- **One published port, on 127.0.0.1 only.** Without `--port`, Docker picks a
  free host port, so two servers never collide. With `--port <n>`, a port
  already in use fails with Docker's message and exit 125.
- The same limits, six capabilities, `no-new-privileges` and
  [proxy settings](#proxy-settings) as a run's container, and no time limit.

These are defaults, and your [Docker options](#docker-options) win over them.

<details>
<summary><strong>Running and stopping a server, and its exit codes</strong></summary>

On Docker Desktop for Windows, a change on the host doesn't wake a file
watcher inside the container, so make the dev server poll: in the example,
`CHOKIDAR_USEPOLLING=1` before the command, or Vite's `server.watch.usePolling`.
Each start copies the image's content into each writable volume, so a large
`node_modules` makes the start slower.

`serve` runs in the foreground until you stop it or the server exits. It
prints `serving <name> at http://127.0.0.1:<port>/ (stop with Ctrl-C).` on
stderr once Docker has published the port. That means the port is published,
not that the server is listening yet: the server's own output says when it
does. The server's output goes to stdout, or to stderr with `--json`.

Stop it with Ctrl-C, or with a signal such as SIGTERM to athanor's process (an
agent that stops a background task sends one). athanor then removes the
container and its volumes. Don't kill athanor's process hard: on Windows that
leaves the container running until the next `athanor serve` removes it, and
`athanor status` lists it as an orphan until then. On Linux, a hard
kill ends the container's input, and the server stops within a few seconds.

| Exit | Outcome | Meaning |
| --- | --- | --- |
| 130 | `stopped` | a signal ended it |
| the server's own | `exited` | the server exited by itself, with any code, 0 too |
| 137 | `memory` | Docker reports the memory limit killed a process |
| 125 | `error` | athanor could not serve: configuration, build, Docker, a port in use, or a published port Docker did not report |

</details>

<details>
<summary><strong>Output with <code>--json</code></strong></summary>

With `--json`, stdout holds one JSON object per line. The first is
`{ "schema": 1, "event": "serving", "server", "url", "port", "lock" }`, written once the port is
published. The last, always, is `{ "schema": 1, "event": "ended", "outcome", "exitCode", "ranMs"?, "message"?, "next"? }`;
`next`, with `message` on an error, says what to do instead, as the `NEXT:` line on stderr does.
`ranMs` is how long the container ran, and it is there only when the server
started (the container printed athanor's start marker). In `serving`, `server` is the server's name and `lock` its server lock
number; in `athanor status --json`, `server` is the lock number. A failure before `serving` writes only the `ended` line, with
`outcome: "error"`, a bad flag or a configuration error included. `serve` never
writes `run`'s error object.

</details>

<details>
<summary><strong>Server locks, the engine a server needs, and older versions</strong></summary>

A server holds no run slot, so a server doesn't make a test run wait. It holds
a server lock instead: `maxServers` in the machine configuration (default 2)
is how many run at once on the machine. With every lock held, `serve` exits
125 at once and says so. A lock that another starting `serve` holds only for a
moment, to clear a leftover container, doesn't count: `serve` waits for it, up
to 30 seconds. `athanor status` lists the held locks and any server
container. If you lower `maxServers` below a container's lock number, the next
`serve` doesn't sweep it; remove it with `docker rm -f -v <name>`.

`serve` needs a Docker engine on this machine, and refuses any other, even
with `allowRemoteDocker`: a bind mount takes its path from the engine's
machine, and 127.0.0.1 is that machine's. A remote builder stays under a
run's rules.

athanor 0.2.0 is the first release with `serve`. A repo that adds `servers`,
or a machine file that adds `maxServers`, needs 0.2.0 or later wherever
athanor runs on it, CI included: an older athanor refuses the unknown key and
runs nothing.

</details>

## Docker options

athanor starts a run or a server with its own defaults: 2g of memory, 1024
processes, Docker's default network and six Linux capabilities. Any other
`docker run` option goes in `dockerOptions`, in the repo's configuration or the
machine's:

```json
{ "dockerOptions": ["--gpus=all", "--shm-size=1g", "--volume=npm-cache:/root/.npm"] }
```

That list covers every run and server. One command or server can have its own,
such as no network for the tests alone:

```json
"commands": { "test": { "argv": ["npm", "test"], "dockerOptions": ["--network=none"] } }
```

For one run or server, give it on the command line, once for each option:

```sh
athanor run --docker-option --network=none --docker-option --memory=4g test
athanor serve --docker-option --cap-add=NET_ADMIN dev
```

Write each option in its long form, with `=` before the value. The order is
athanor's defaults, the repo's list, the command's or server's own, the machine,
then the command line, and the last one wins. Options that Docker lets you repeat, such as `--volume` and `--env`,
add up. The image build takes none of them.
athanor 0.5.0 and older refuse the `dockerOptions` key.

The machine's ceilings, such as `maxMemory`, don't hold a repo's `--memory`,
`--cpus` or `--pids-limit`. To give every run and server one value, set that option in
the machine's `dockerOptions`. Where `--memory-swap` is set too, give both:
Docker refuses a memory above it.

- **Ports.** `--publish=5432:5432` opens the port to your local network, and two
  runs at once can't both have it. `--publish=127.0.0.1::5432` keeps it on this
  machine, on a free port Docker picks.
- **Folders.** Don't mount one over `$HOME/work` in the container: athanor
  unpacks the snapshot there and commits it with git.
- **Secrets.** Write `--env=NAME` with no value, and Docker takes it from your
  shell, so it stays out of the file and the command line. The test or server and the
  engine's record of the container still get it.

In a server:

- **Its files.** A mount on the image's `WORKDIR` takes the place of the
  read-only working tree, and one on a `writable` folder the place of its volume.
- **Its port.** `--publish` adds a port to the one on 127.0.0.1. With
  `--network=host` the server is on its own `port`, `--port` does nothing, and a
  server that listens on `0.0.0.0` is open to your local network.

Seven options break a run, a server or its result, so athanor refuses them:
`--name`, `--detach`, `--interactive`, `--tty`, `--rm`, `--restart` and `--pid`.
A server also refuses `--attach`, and a network that leaves it no port:
`--network=none` or `--network=container:<name>`.

## Machine configuration

An optional `~/.athanor/config.json` (or `$ATHANOR_HOME/config.json`):

```json
{ "maxRuns": 2, "memory": "2g", "timeoutMinutes": 30, "pruneDays": 30,
  "maxMemory": "8g", "maxTimeoutMinutes": 120, "allowPlainTcp": false,
  "allowRemoteDocker": false, "maxOutputMegabytes": 1024,
  "processes": 1024, "maxProcesses": 1024, "maxServers": 2,
  "dockerOptions": [] }
```

It holds the run limit, the default limits of a run, the ceilings a repo's
values are held to, the size cap for a copy to `--output`, and the default age
for `prune`.

<details>
<summary><strong>What each key does</strong></summary>

| Key | Default | What it sets |
| --- | --- | --- |
| `maxRuns` | 2 | How many `athanor run`s go at once on the machine. `ATHANOR_MAX_RUNS` overrides it for one shell or for CI. |
| `maxServers` | 2 | How many `athanor serve` servers run at once on the machine. A positive whole number, with no environment variable. |
| `memory`, `cpus`, `timeoutMinutes`, `processes` | 2g, none, 30, and the smaller of 1024 and `maxProcesses` | A run's limits when the repo sets none. With no `cpus` here or in the repo (and no `maxCpus`), a run has no CPU limit. |
| `maxMemory`, `maxTimeoutMinutes` | 8g, 120 | Ceilings. A repo value above a `max*` ceiling is an error. |
| `maxCpus` | none | The ceiling for `cpus`. When you set it, it also gives a run with no `cpus` that many CPUs. |
| `maxProcesses` | 1024 | The ceiling for `processes`. Raising it never raises the default, and lowering it below 1024 lowers the default. |
| `maxOutputMegabytes` | 1024 | The most file content a copy to `--output` writes. A repo cannot set it. |
| `dockerOptions` | none | Docker options for every run and server on this machine: see [Docker options](#docker-options). |
| `pruneDays` | 30 | The default age for `athanor prune` and daily post-run clean-up. |
| `allowRemoteDocker`, `allowPlainTcp` | `false` | Let runs use an engine or builder on another machine, or plain tcp: see [Platforms and the Docker engine](#platforms-and-the-docker-engine). |

On macOS, a run limit or `maxServers` above 64 is an error.

Docker refuses a `cpus` above the CPUs the engine has, and the run then ends
with exit 125 and Docker's message. On Docker Desktop the engine's CPUs are the
VM's, which can be fewer than the host's, so keep `maxCpus` at or below the
engine's CPUs.

Every athanor on the machine reads this file. Once it holds `dockerOptions`,
athanor 0.5.0 and older refuse it, and every run with it. Once it holds `processes`,
`maxProcesses` or `maxServers`, athanor 0.1.1 and older refuse it, and every
run with them.

</details>

The state folder holds copies of your uncommitted files while a run lasts, and
[for longer after a run that was killed hard](#after-a-run-that-was-killed-hard). With a base, it also holds a
pack of the history from the merge base onward, until the run has streamed it
into the container (or, if it can't be removed then, until the run ends), and
for as long after a run that was killed hard. athanor sets no private mode
on the folder: on Linux and macOS your umask does, which often lets other
accounts read it. Run `mkdir -p ~/.athanor && chmod 700 ~/.athanor`, with your
`ATHANOR_HOME` folder in place of `~/.athanor` if you set one.

## Platforms and the Docker engine

athanor needs Node 24 or later, git 2.32 or later, and a Docker engine: Docker
Desktop on Windows and macOS; Docker Engine, rootful or rootless, on Linux.
Podman's Docker API is not tested, and the threat model doesn't cover it. It is tested on Node 24, and on Node 26 on Linux
only. On macOS, athanor is tested only in CI, on Apple Silicon and without a
Docker engine. Docker Desktop, Colima and OrbStack are expected to work there,
but none is checked on a Mac, and nor is an Intel Mac.

athanor uses the Docker engine and buildx builder you have configured
(`DOCKER_HOST`, the Docker context and the buildx builder) when they are on
this machine: a unix socket, Docker Desktop's local pipe, or tcp to a loopback
address. `athanor run` refuses an engine or builder on another machine,
because your build context and your snapshot, uncommitted changes included,
would go to that machine. To use one anyway (an ssh engine, a build box, a
remote builder, or CI running Docker inside Docker on another host), set
`"allowRemoteDocker": true` in the machine configuration; each run then names
the engine or builder before it builds.

<details>
<summary><strong>A plain tcp engine or builder</strong></summary>

A plain `tcp://` engine or builder without TLS verification is refused too,
because your work and the test output would cross the network unencrypted.
Use `ssh://`, tcp with TLS verification, or a local engine; loopback addresses
pass. On a network you trust (a home lab, an office build box, a VM on this
machine, or CI running Docker inside Docker), set `"allowPlainTcp": true` in
the machine configuration; plain tcp to another host needs both keys. A repo
cannot set either. The machine configuration is read from the state folder,
which `ATHANOR_HOME` moves, so whoever sets a run's environment also chooses
which machine configuration it reads.

</details>

Don't run athanor on a Docker engine shared with people you don't trust:
anyone with access to the engine can read your runs and change their results.
Teammates you trust on an office build box are fine.

## Release candidates

Before a stable version ships, a release candidate may be published as
`X.Y.Z-rc.N`, such as `0.3.0-rc.1`, under the npm dist-tag `next`. A plain
`npm install @mephistopheles4/athanor` and `@latest` never receive one. To try
one, install `@mephistopheles4/athanor@next`, or pin the exact version,
`@mephistopheles4/athanor@0.3.0-rc.1`.

A repo opts in by pinning the exact rc in mise, for example
`mise use npm:@mephistopheles4/athanor@0.3.0-rc.1`. A mise pin that names no
rc (`latest`, or a prefix such as `0.3`) resolves to a stable release. A
published rc never changes, and the stable version may differ from it, so move
the pin to the stable version when it ships. `@next` keeps pointing at the last
rc until a newer one is published.

## Disk

On a local Docker engine, `athanor run` cleans up its own stopped orphan
containers and old `athanor:<hash>` images automatically after a finished run,
at most once every 24 hours per state folder, using the same `pruneDays` age
(default 30) and in-use rules as `athanor prune`. Clean-up runs after the slot
is released, stops after 5 seconds if Docker is slow, skips remote engines, and
never changes a run's exit code or `--json` output.

`athanor prune` removes athanor's own old images on demand. Neither clears
Docker's build cache, which can hold copies of build contexts. Clear it with:

```bash
docker builder prune
```

With a named buildx builder, clear its cache with
`docker buildx prune --builder <name>`. With a remote engine or builder, these
copies sit on that machine.

### After a run that was killed hard

A run ended by a crash, a power cut or `kill -9` can't clean up. It leaves:

| What | What it holds | How long it stays | Remove it now |
| --- | --- | --- | --- |
| Its folder in `~/.athanor/runs/` | Copies of your files, uncommitted edits and files named with `--ignored` included, and with a base the history from the merge base onward | Until the first `run`, `serve` or `prune` that starts more than a day later | Delete the folder. Its name starts with the run's process id |
| Its run file, `~/.athanor/runs/<id>.json` | The command with its arguments, the worktree path, the branch and `ATHANOR_OWNER` | Until the first `run` that starts more than 10 minutes later, or the first `serve` or `prune` more than a day later | Delete the file. Its `pid` is the run's process id |
| Its container, `athanor-slot-<n>` | The snapshot | The test ends at its time limit plus a minute; the stopped container stays until the next run on that slot or the next daily post-run clean-up | `docker rm -f -v athanor-slot-<n>` |
| The built image, `athanor:<hash>` | What your Dockerfile put in it | Until the next daily post-run clean-up or `athanor prune` once it has gone unused for 30 days, or your `pruneDays` | Remove the container first, then `docker rmi athanor:<hash>` |

`athanor status` lists the containers and who holds each slot: leave a slot
that a live run holds alone. With `ATHANOR_HOME` set, look in that folder
instead of `~/.athanor`. On Windows the state folder takes the access rules of
the folder it sits in; on Linux and macOS, [your umask decides](#machine-configuration)
who can read it.

## Proxy settings

A test run, a server and the image build get the proxy settings in your Docker
client configuration, as any container does, so they can reach the network from
behind a proxy. A password in them reaches the test code, the server and the
Dockerfile, and sits in the engine's record of the container. All three are a
repo's own code, which is out of scope in
[the threat model](docs/threat-model.md#scope).

## Secrets

Keep secrets out of the files a run sends: everything tracked in the repo (a
file added with `git add -N` included) goes into the container, and with
`--untracked` so does every untracked file git doesn't ignore. With `--ignored`, so does every file you name, and everything in a folder you name, any secret included. `--ignored` never adds it to an image or the build cache, and the run removes its copies when it ends, unless it is [killed hard](#after-a-run-that-was-killed-hard). The container has network access, so the test code can send any of it out. With a base, the commits from the merge base onward go too, with every file they hold, deleted ones included. Everything
tracked under `context` plus each `inputs` file goes into the image build,
which has network access; the repo's untracked files never do, unless a path
on the configuration side takes them. With an
[outside configuration](#an-outside-configuration), every file in a context on
the configuration side goes into the build, as does each file it names there. With a remote engine, an operator can also choose the
files a copy to `--output` brings back.

## What athanor doesn't protect you from

Each line names the accepted threat class in
[the threat model](docs/threat-model.md#accepted-threat-classes) it comes from,
or says it is out of scope, as the machine's, a repo's own code or a third
party's, in the threat model's [Scope](docs/threat-model.md#scope); the threat model holds the
full class.

- **A repo you don't trust.** athanor is not a sandbox: it keeps parallel
  runs from colliding, and does not contain a hostile repo. The image build,
  the test run and a server all have the network and your Docker client's
  proxy settings, passwords included. A test that forgets to fake a service can
  reach the real one, as it can on your machine, and a hijacked package can
  send your snapshot out. A test can also reach services on your machine and
  your local network. The tests run as root unless the
  Dockerfile names another user. The repo's `dockerOptions` can give a test or a
  server a folder of your machine, or a value from your environment. Everything
  tracked under `context`, a file added with `git add -N` included, reaches
  that build. On Windows, and on any system when your PATH holds a relative
  entry such as `.`, a program file in the repo, or in the folder you run
  athanor from, can also be started in place of git or docker, and then runs on
  your machine, outside any container. Use athanor only on repos you trust to
  build. Keep relative entries out of your PATH, and on Windows use it only on
  repos you would run on your machine. Out of scope: a repo's own code, in the
  threat model's
  [Scope](docs/threat-model.md#scope).
- **What an outside configuration sends.** A context on the configuration side
  puts every file under its folder into the image build, which has the network:
  secrets, ignored files and all, but nothing named `.git`. Keep that folder to
  what the build needs, and read the source line on each run: `ATHANOR_CONFIG`
  left set applies to every repo you then run athanor in. The configuration file
  and its Dockerfile decide what runs, so use only ones you trust. Out of scope:
  files on your machine are the machine's, in the threat model's
  [Scope](docs/threat-model.md#scope).
- **A shared or remote engine.** Anyone who can use the engine can read your
  runs, any file you name with `--ignored`, any value in a Docker option and a
  password in your Docker client's proxy settings included, and change
  their results. With `allowRemoteDocker`, the engine's or
  builder's operator receives your work, decides the result and chooses the
  files an `--output` copy brings back, and a builder
  can ask this machine for your registry login. Don't share an engine with
  people you don't trust, and set `allowRemoteDocker` only for an engine and
  builder whose operator you trust with your work and your registry login.
  Accepted class "A shared or remote engine, and the network".
- **Plain tcp.** With `allowPlainTcp`, your work, the test output and copied
  outputs cross the network unencrypted. Set it only on a network you trust. Accepted class "A shared or remote engine, and the network".
- **A local address that leads elsewhere.** A socket, pipe or loopback port
  that athanor counts as local can be forwarded to another machine, or held by
  another local program. athanor checks your engine and builder once, so know
  where your Docker endpoint leads, and don't edit your Docker context or builder
  while a run or server is starting or waiting. Accepted class
  "A shared or remote engine, and the network"; a local program holding it is
  the machine's, out of scope.
- **The Windows slot pipe on the network.** On Windows, a user elsewhere on
  the network may be able to read what slot holders report:
  pid, start time, repo folder name, limit and a random run id, and, for a server, its name and port. On a network whose signed-in
  users you don't trust with those details, keep repo folder names you'd
  rather not show off the machine's runs. Accepted class "The Windows slot
  pipe on the network".
- **Containers on a Mac.** On macOS a test run, a `serve` container and an
  image build can reach your Mac's own loopback (on Docker Desktop through
  `host.docker.internal`) and read what slot holders report: pid,
  start time, repo folder name, limit and a random run id, and, for a server, its name and port.
  They can't hold or block a lock. Don't run
  athanor on a repo whose folder name those containers shouldn't see. Accepted
  class "The macOS lock ports and containers".
- **A lock port another program holds or shares.** On macOS each lock is a port
  on 127.0.0.1: run slot n is 47300 + n, and server lock n is 47400 + n (a
  later version may change these numbers). A program that holds one makes that lock look taken; `athanor status` then
  names the port, and `lsof -nP -iTCP:<port> -sTCP:LISTEN` shows the program.
  A program that listens on every address on that port does not block the lock:
  athanor listens beside it, and that program's clients on 127.0.0.1 reach
  athanor instead. Stop or move such a program. Out of scope: the machine, in
  the threat model's [Scope](docs/threat-model.md#scope).
- **A server's or a run's port.** A port that `--publish` opens with no address, or that a test or a server opens on every address with `--network=host`, is open to your local network while it runs. By default `athanor serve` binds to 127.0.0.1, so any program on this machine, and any other container on Docker's default network, a test run's included, can reach your dev server. On Linux, use Docker Engine 28.0 or later: older engines let other hosts on your network reach ports on 127.0.0.1. Don't serve on a machine whose other users you don't trust with your dev server. The older-engine case and another container on Docker's default network are the accepted class "A server's or a run's port on the network"; a program or account on this machine is the machine's, out of scope.
- **Other programs on your machine.** Any program on the machine can block
  runs, read or fake what `status` shows about slot holders, and, with the
  privilege to impersonate clients, act as you on a slot connection. Don't
  run athanor on a machine where you don't trust the other programs. Once a
  program, process or agent on
  your machine or in your sandbox works against you, it can plant programs a
  bare command name runs, change files a session or a hook reads, and act as a
  session would. athanor does not defend against it. Keep the machine and the
  sandbox free of what you don't trust. Out of scope: the machine, in the
  threat model's [Scope](docs/threat-model.md#scope).
- **CPU.** With no `cpus` and no `maxCpus`, a run can use every CPU the
  engine has. A test that kills athanor's time limit inside the container,
  when athanor itself is killed hard, can leave the container running until
  the slot is next used, and it keeps the run's snapshot, uncommitted files
  included, until it is removed. A server killed hard on Windows keeps running until the next `athanor serve`; `athanor status` shows it, and `docker rm -f -v <name>` removes it. Set `maxCpus` for a bound. Out of scope: machine load is the
  machine's.
- **Processes.** If you raise `maxProcesses`, or a repo sets `--pids-limit` in
  its `dockerOptions`, a run's test code can start up to that many processes. All runs share the engine's process table,
  the whole host's on Linux. Filling it stops the engine and other programs
  from starting processes, and can keep athanor from stopping a run at its
  time limit. A container left running then may not be removable until you
  restart the engine (on Linux, recover the host), and until it is removed it
  keeps the run's snapshot, uncommitted files included. A restart stops it but
  does not remove it: the next run on its slot removes it, or you remove it
  yourself (`athanor status` lists it). Keep `maxProcesses`
  times your largest run limit well below your
  engine's process limit ([Set up a repo](#set-up-a-repo) shows how to read
  it). Out of scope: machine load is the machine's.
- **Your git configuration.** The git calls that record uncommitted work take
  your `GIT_*` variables and run your clean filters (files added with `git add -N` included), and Git LFS
  can copy uncommitted files into `.git/lfs`
  (see [Use](#use)). The step that packs your files reads your git settings, so
  one there can change what the container and the build get. In a repo with a clean filter such as Git LFS, commit
  your work before a run if the filter must not see it. Out of scope: your git
  configuration and environment are the machine's (ADR 0042).
- **What a copied file holds.** With `--output`, a report the test code wrote
  lands on your machine as written, and athanor checks names and types, never
  content. Opening it, or a viewer previewing it, does what it holds. Showing
  the folder can be enough: Windows may sign in to a place that a
  `desktop.ini`, `.lnk`, `.url` or theme file names. A copied folder can also
  be laid out as a bare git repository: set
  `safe.bareRepository=explicit` in your git configuration so git does not
  treat it as one. Open
  outputs from a repo you trust to build. Out of scope, a repo's own code;
  from a remote engine, accepted class "A shared or remote engine, and the
  network".
- **Plain files in the `--output` folder.** Copied outputs are ordinary files,
  with nothing encrypting them. They rely on your disk encryption and the
  folder's access rules, and athanor sets no private mode on it; keep the folder
  where only you can read it. Out of
  scope: files left on the machine are the machine's.
- **Who can read the state folder.** On Linux and macOS its mode comes from
  your umask, so other accounts may be able to read the copies of your files and
  history in it. Make it private, as
  [the configuration section](#machine-configuration) says. Out of scope: other
  accounts on the machine are the machine's.
- **Command arguments.** The words after `<name> --` are visible in your
  machine's process list, in `docker inspect` on the engine, and to a remote
  engine's operator. While a run lives, its run file in the state folder holds
  them too, with the worktree path, the branch and `ATHANOR_OWNER`. Don't pass
  secrets as command arguments. The process list and the state folder are the
  machine's, out of scope; the engine's record, which also holds the run's
  labels (`ATHANOR_OWNER`, the repo folder name and the command's name), for a
  shared or remote engine, is the accepted class "A shared or remote engine,
  and the network".
- **Who can change the `--output` parent.** On Windows the folder inherits its
  parent's access rules, and under a parent other accounts can change, on any
  platform, they can read the copy or redirect a write while it runs. athanor
  does not check the parent: pick one under your user profile. Out of scope:
  other accounts on the machine are the machine's.
- **Your account name in messages.** Any message about the machine
  configuration file (a refusal, a bad value, an unknown key, a value above a
  ceiling) names it by its full path, and a git error about an `--ignored`
  path or from a named base's steps can name a path in the state folder or the
  repo's own path;
  both hold your home folder's name. It reaches whatever reads athanor's
  output, such as an agent session's model provider; keep that output out of
  places your account name shouldn't go. Out of scope: athanor's output goes
  where its caller sends it, an agent session's model provider included, a
  third party you rely on.
- **A named base.** With `--base` or a command's `base`, a run also sends the
  history from the merge base onward: files deleted since, and commit
  messages, authors' names, emails and dates. The test code can read it, and
  it goes wherever your snapshot goes, a remote or shared engine and plain tcp
  included. Name a base only for checks that need it, and remove a leaked
  secret from the history, not only from the tree. Where it goes to an engine
  shared with others or beyond this machine, accepted class "A shared or remote
  engine, and the network".

## More

- [AGENTS.md](AGENTS.md): rules for changing athanor.
- [docs/threat-model.md](docs/threat-model.md) and [SECURITY.md](SECURITY.md).
- [docs/adr/](docs/adr/): the lasting decisions.

Licence: MIT.
