# Claims: running a test, the snapshot and serve

Each claim names the tests titled by its id, or how it is checked without one. The [philosophy](01-philosophy.md), [design patterns](02-design-patterns.md) and [modules](03-modules.md) cover all of athanor.

<!-- toc -->

- [Running a test](#running-a-test)
  - [Running the test](#running-the-test)
  - [What reaches the container](#what-reaches-the-container)
  - [The time limit, interrupts and cleanup](#the-time-limit-interrupts-and-cleanup)
  - [How a run ends](#how-a-run-ends)
  - [Outputs](#outputs)
  - [The command line and the result](#the-command-line-and-the-result)
- [The snapshot and the image](#the-snapshot-and-the-image)
  - [The image and its tag](#the-image-and-its-tag)
  - [What the snapshot holds](#what-the-snapshot-holds)
  - [The repo after a run](#the-repo-after-a-run)
  - [The archive step](#the-archive-step)
  - [Naming a base](#naming-a-base)
  - [What a base carries](#what-a-base-carries)
  - [A base inside the container](#a-base-inside-the-container)
- [Serving](#serving)
  - [Configuration](#configuration)
  - [The container](#the-container)
  - [Serving and ending](#serving-and-ending)
  - [Server locks and leftovers](#server-locks-and-leftovers)
  - [Status and prune](#status-and-prune)
  - [On a real engine](#on-a-real-engine)

<!-- /toc -->

## Running a test

### Running the test

**C1.** A run builds the test image when it is missing, streams the test's stdout and stderr to the caller as written, and exits with the test command's exit code: outcome `pass` on 0 and `fail` on any other. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**C16.** The test command reaches the container as the same literal arguments, shell characters, quotes and spaces included, after `sh -c <boot script> athanor`. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**D1.** Every boot script, the two base variants included, starts its in-container timer as `kill -KILL -1`, words that both dash and busybox read as a signal to every process. Test: [`toolchain.test.ts`](../../test/fast/toolchain.test.ts).

### What reaches the container

**C19.** With no Docker options given, the test's `docker run` options are one fixed list: `-i --init --pull never --log-driver none`, the slot's container name, `--network bridge`, the limits, `no-new-privileges`, the capability options, one `-e` value and athanor's labels. athanor passes no host environment value, host folder or socket to the container. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**P2.** The only `-e` value athanor gives is `ATHANOR_GRACE_LIMIT`, and no `-e` is the bare `-e NAME`, which would copy the host's value in. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**U1.** With no `cpus` in the configuration and no `maxCpus` on the machine, `docker run` gets no `--cpus` option. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**U6.** On a real engine, such a run's container has no CPU limit. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**C7.** On a real engine, the container gets the memory limit as both its memory and its memory-swap (2g by default), the process limit (1024 by default), `no-new-privileges`, Docker's default `bridge` network and no bind mount. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**RN2.** Two runs at once can listen on the same port: each container has its own ports, and neither takes the other's. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**K1.** With no Docker options given, `docker run` gets `--cap-drop ALL` and then `--cap-add` for exactly `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `KILL`, `SETUID` and `SETGID`, right after `no-new-privileges` and before the first `-e`, with no other capability option and no `--privileged`. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**K2.** In a real container the test's bounding and effective capability sets are exactly those six. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**N6.** A command's own `processes` value, under a raised `maxProcesses`, reaches the real container as its process limit. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**RN6.** `dockerOptions` in the repo's configuration, then on the command's own entry, then in the machine's, then each `--docker-option` follow athanor's defaults, in that order, and come before the image. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`cli.test.ts`](../../test/fast/cli.test.ts).

**RN7.** A network, a memory or a dropped capability given as a Docker option takes the place of athanor's own: only the last place that names a network keeps it, the swap follows the memory, and a dropped capability is not added back. On a real engine each takes effect. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**RN8.** The labels athanor gives and `ATHANOR_GRACE_LIMIT` come after every Docker option, so on a real engine they hold when an option sets the same name. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**RN9.** `--name`, `--detach`, `--interactive`, `--tty`, `--rm`, `--restart` and `--pid`, and an entry that is not one option in long form, exit 125 before any Docker call; the message names the place that set it and what to do. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**RN10.** When the test never starts, the message says whether `docker run` itself failed, and names the Docker options in use as a possible cause, without their values. Test: [`run.test.ts`](../../test/fast/run.test.ts).

### The time limit, interrupts and cleanup

**C11.** At the time limit the host removes the container and the run ends with outcome `timeout`, exit 124. A second timer inside the container, at the limit plus 60 seconds of grace, ends every process there, so a container whose caller was killed hard ends by itself. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**K4.** The in-container timer also ends a test that switched to another user after its caller was killed hard. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**C12.** An interrupt (`SIGINT`, `SIGTERM` or `SIGHUP` to the CLI, `SIGBREAK` too on Windows, or the core's abort signal) removes the container, frees the slot and ends the run within seconds with outcome `interrupted`, exit 130; an interrupt during the image build ends it the same way and starts no container. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts), [`slots.test.ts`](../../test/fast/slots.test.ts).

**C10.** A run removes a leftover athanor container on its slot before it starts its own, so a caller killed hard frees its slot and the next run on that slot clears what it left. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

### How a run ends

**C25.** A run passes only when the whole snapshot was unpacked and the test ran: a failed unpack, a `docker run` that fails before the test, an image that never prints the boot marker, a failed `docker inspect`, or a `git archive` that fails part way each end with outcome `error`, exit 125, and a test that itself exits 125 is `fail`. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**V1.** When the memory limit killed any process in the container, the run ends with outcome `memory`, exit 137, and `containerExitCode` holds the container's own exit: 137 when the test itself was killed, and otherwise the test's exit after another process was killed. No `pass`, `fail` or `timeout` result has `containerExitCode`. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**V2.** After a memory run, the result line says "the test exited N, but the memory limit killed a process in the container" when the container's exit N is not 137, and "the memory limit ended the run" when it is. Test: [`cli.test.ts`](../../test/fast/cli.test.ts).

**N9.** A test that hits its process limit ends with its own exit code and outcome `fail`, never `memory` or `error`. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

### Outputs

**M10.** A command whose `outputs` is not a list of plain relative paths ends the run with exit 125 before any Docker call, and the message names `commands.<name>.outputs`. Refused are an absolute path, a drive, a backslash, an empty, `.` or `..` part, `.git` in any case, any of `< > : " | ? *`, a Windows device name, a trailing dot or space, a control or format character, and two entries that are equal, nested or differ only in case ([ADR 0050](../adr/0050-what-a-copy-of-outputs-keeps-counts-and-refuses.md) says which names those are). An empty list is allowed. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M11.** A bad `--output` ends the run with exit 125 before any Docker call and creates nothing: a command with no outputs or the `--` form, a path that exists (a dangling link included), a missing parent, a folder named `.git` or one whose parent's real path lies in a `.git` folder, or no folder after the flag. `maxOutputMegabytes` is a machine-only key, and a bad value of it exits 125 the same way. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M12.** athanor copies each output with `docker cp` from the container's work folder, by the container's ID and with the run's pinned Docker context, after it reads the exit and before it removes the container. Files land byte for byte under the output's whole declared path, a relative `--output` is taken from the run's folder and no message shows its full path, and after a failing test the files land and the exit code stays the test's own. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M13.** A tar stream that breaks a name rule or the tar format, holds an entry outside its output, or passes the size or entry cap, and a write that fails or stops partway, end the run with outcome `error`, exit 125, and `testExitCode` holding the test's exit. The size cap counts the content of the files written, and the entry cap each file, folder made and skipped entry, once each and across all outputs. Everything the copy made is removed, a failed removal is tried again, a line names the folder when something still stays, and the repo is unchanged. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M14.** Every regular file, `desktop.ini` included, is copied, and so is a hard link, as a file with the same content, when the name it links to landed from the same output. Symbolic links, devices, FIFOs and any other hard link are skipped and counted in `outputs.skipped`, and a line names each hard link skipped, with control and format characters escaped. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M15.** The copy runs only after a test that passed, failed or hit the memory limit, never after a timeout, an interrupt or an error. An interrupt during the copy ends the run `interrupted` with the folder and the container removed, a copy past its own 10-minute bound, counted from its start, ends `error`, neither the copy nor the command waits for Docker's program to end, and a failed `docker cp` is quoted without the ssh login in its text. An output is missing, and the copy goes on, only when Docker says the path is not in the container; a line names it. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**V3.** When the copy fails after a memory run, the result keeps `testExitCode` 137 and `containerExitCode` the container's own exit, and the message says whether the test exited on its own after a process was killed. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**V4.** After a memory run in which the test exited 0, the outputs are still copied and the outcome stays `memory`. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

**M16.** On a real engine, outputs come out of the container: files in nested folders land, a hard link lands as a file, a symbolic link is skipped, a missing output is named in `outputs.missing`, and no container is left. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**M17.** The boot script's `athanor-work` line never reaches the caller, with or without `--output`, and a line like it after the boot marker is test output. A run that copies needs exactly one work line holding an absolute path with no control or format character; otherwise it ends with exit 125 and copies nothing. Test: [`copy-out.test.ts`](../../test/fast/copy-out.test.ts).

### The command line and the result

**C15.** With `--json`, stdout holds exactly one JSON object and everything else goes to stderr, the test's own stdout included; `run`, `status` and `prune` each write their own object. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**NX1.** Every refusal with exit 125, from the argument parser or from the core, prints `athanor: <what happened>` and then `NEXT: <what to do instead>` on stderr, and with `--json` the error result carries the same text as `message` and `next`. Test: [`cli.test.ts`](../../test/fast/cli.test.ts).

**C20.** `athanor --version` prints the package's version and exits 0. Test: [`cli.test.ts`](../../test/fast/cli.test.ts).

**RN3.** `athanor --help` lists every command with one line each, and `athanor <command> --help` lists that command's flags. Both print on stdout and exit 0. After `--`, `--help` belongs to the test command. Test: [`cli.test.ts`](../../test/fast/cli.test.ts).

**G8.** When `git` or `docker` is not on PATH, the run ends with the message `<program> was not found on PATH.` and a `NEXT:` line to install it or add its folder to PATH. Test: [`proc.test.ts`](../../test/fast/proc.test.ts).

**I22.** Output athanor captures from a program keeps a multibyte character that arrived split across two chunks. Test: [`proc.test.ts`](../../test/fast/proc.test.ts).

## The snapshot and the image

### The image and its tag

**C2.** A second run with unchanged build files makes no build: it reuses the tag, and its result says `built: false`. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**C3.** A clone and a worktree of one repo, with the same Dockerfile and inputs, get the same tag, `athanor:` and 32 hex digits; a change to one input's bytes gives another. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**RN1.** Naming another Dockerfile in the same context builds that one under another tag, for a repo configuration and an outside one, and naming the first again reuses its image. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**C28.** Only the hashed set reaches the build, the tracked files under `context` and each `inputs` file at its repo-relative path, never an ignored or untracked file, even with `--untracked` or `--ignored`, and a repo's `tar.umask` changes neither the tag nor the modes. An input git doesn't track, an input that is a folder, an input whose place a context file takes, and a Dockerfile outside the context each exit 125 before any build, while an input keeps its executable bit, an input name is literal, and a file marked `export-ignore` still reaches the build. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**MC8.** On Windows and macOS, a `context` spelled in another case than the folder on disk names the same folder, and the run passes. It runs on Windows and macOS only. Test: [`run.test.ts`](../../test/fast/run.test.ts).

### What the snapshot holds

**C4.** An uncommitted edit to a tracked file, staged or not, reaches the container, and `export-ignore` and `export-subst` change nothing in what reaches it. The stash list, the index, `git status` and the refs are the same after the run. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**C5.** An untracked file git doesn't ignore is left out by default and counted in `untrackedLeftOut`, and `--untracked` includes it; an ignored file is left out either way unless `--ignored` names it (RN4), and the index is unchanged in both. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**RN4.** `--ignored <path>`, given once for each path, puts that file or whole folder in the snapshot at its content now, with or without `--untracked` or a base. The path is literal and taken from the current folder. An untracked file git doesn't ignore goes too, and a tracked one as in any run. Other ignored files stay out, the image tag and the build don't change, and the repo's index, refs, stash list, status and objects are the same after the run. A path that doesn't exist, is outside the repo or gives no file, and a submodule or a folder that holds one or another git repository, each exit 125 before any container. Tests: [`run.test.ts`](../../test/fast/run.test.ts), [`base.test.ts`](../../test/fast/base.test.ts), [`cli.test.ts`](../../test/fast/cli.test.ts).

**RN5.** A run sends the tracked files the index holds. A file taken out of the index and still on disk isn't sent when git ignores it; when git doesn't, it is untracked: counted in `untrackedLeftOut`, and sent with `--untracked`. That holds before the removal is committed. An ignored file added with `git add -f` is tracked, and is sent with or without `--untracked`. A file marked `skip-worktree` or `assume-unchanged` goes as the index holds it. With a base, the commits it carries go with every file they hold (ADR 0032). Test: [`run.test.ts`](../../test/fast/run.test.ts).

**M8.** A file added with `git add -N` is in the snapshot at its working-tree content, alone, beside a modified file or with `--untracked`, and in the build context when it is under `context`; the repo's index, status, refs and stash list are unchanged. Test: [`git.test.ts`](../../test/fast/git.test.ts).

**M9.** A file added with `git add -N` and since deleted is in neither the snapshot nor the build context, and the run passes. Test: [`git.test.ts`](../../test/fast/git.test.ts).

**Q1.** An edit of the same size made in the same second as the index's last write is in the snapshot: the index copy keeps the real index's time. Test: [`git.test.ts`](../../test/fast/git.test.ts).

### The repo after a run

**C21.** A run, with or without `--untracked`, leaves the repo's working tree, index (its bytes and time), refs, stash list and the files of its git folder as they were, and leaves no temporary index or object folder in the state folder. A host clean filter, such as Git LFS's, can still write in the git folder (ADR 0042). Test: [`run.test.ts`](../../test/fast/run.test.ts).

**C30.** A run adds no object to the repo's object store in either snapshot mode: `git count-objects -v` reports the same counts after it. Test: [`run.test.ts`](../../test/fast/run.test.ts).

### The archive step

**T11.** Both tar streams keep their pinned line endings, global attributes file and file modes against a global git config that sets others: LF stays LF, the snapshot's files have mode 664 and the build context's 644. Test: [`git.test.ts`](../../test/fast/git.test.ts).

**C32.** In a repo with `core.autocrlf=true`, a file stored with LF arrives with LF in the snapshot and in the build context. Test: [`run.test.ts`](../../test/fast/run.test.ts).

**G2.** A `GIT_COMMON_DIR` or `GIT_WORK_TREE` in the environment never reaches the archive folder: the repo's config is not written, both streams carry the committed bytes, and no filter the other repository defines runs. Test: [`archive.test.ts`](../../test/fast/archive.test.ts).

**G5.** A required filter whose smudge always fails, the shape of Git LFS with no store, does not fail the run, and its file arrives in both streams as committed. Test: [`archive.test.ts`](../../test/fast/archive.test.ts).

**G6.** The tree's own `ident` and `working-tree-encoding` attributes still apply in the snapshot, as a checkout would apply them. Test: [`archive.test.ts`](../../test/fast/archive.test.ts).

### Naming a base

**B1.** A base name that is empty, starts with `-`, holds a space or revision syntax exits 125 before any Docker call, naming `--base` or the file and key. A name must then resolve to one branch, remote-tracking branch or tag, given directly: a pseudo ref such as `HEAD`, a commit id, `refs/stash`, a missing or ambiguous name, a name that goes through a symbolic ref, `refs/heads/athanor` and anything under it, and a command's `base` naming a local branch each exit 125 before a slot is taken, with advice that works; a name with a control or format character is taken and shown escaped. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B2.** `--base` overrides a command's `base`, works with a named command that has none and with a whole command after `--`, and a command's `base` reaches only that command. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B8.** A run with a base prints `base <name> at <tip>, merge base <merge base>.` and its result carries `base` with `ref`, `tip` and `mergeBase` as full names and ids, under `schema` 1. Test: [`base.test.ts`](../../test/fast/base.test.ts).

### What a base carries

**B3.** Put into a fresh repo, the carried files give the host's merge bases, the files at the merge base and at the base's tip, the snapshot's tree as the index and `refs/heads/athanor` at the host's HEAD, for a diverged branch, a merged side line, a sha256 repo, either side an ancestor of the other, two merge bases, a linked worktree, and uncommitted and untracked files. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B4.** With a base the stream carries exactly four more files under `.athanor-base/`, holding only the commit, tree and file objects of the carried commits and no remote, hook, setting, stash, reflog or note; a repo that limits its pack size still carries one pack. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B5.** An inherited git setting, such as a promisor remote in `GIT_CONFIG_PARAMETERS`, does not change what a run with a base does. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B6.** Without a base the stream, the boot script and the result are as before bases existed, and a tracked `.athanor-base` rides as any file; with a base the boot script is the fixed one for the repo's object format. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B7.** A tracked `.athanor-base`, an untracked one with `--untracked`, unrelated histories, a shallow clone and a partial clone each exit 125 before a slot is taken and before any container, with no object fetched or written. A failure while building the pack exits 125 with a message that names no path, frees the slot and leaves no scratch folder. Test: [`base.test.ts`](../../test/fast/base.test.ts).

**B9.** A run with a base leaves the repo's stash, index, status, refs and objects as they were and no scratch folder behind, and removes the four carried files as soon as the stream is written, while the container still runs. Test: [`base.test.ts`](../../test/fast/base.test.ts).

### A base inside the container

**B10.** In a real container, a base gives the host's merge base, the snapshot on the host's HEAD on the branch `athanor` (HEAD itself on a clean tree), a shallow list, a clean connectivity check, no remote, none of the host repo's settings and no carried folder left; the time limit and copy-out work as without a base. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**B11.** A check that compares the branch with its base, such as a version-bump rule, fails without a bump and passes with one, as the same check does on the host. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**B12.** An image without git ends a run with a base as an error, exit 125, saying the image needs git, 2.29 or later for a sha256 repo; a run without a base on the same image runs as before. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**GI1.** Every reflog entry a run with a base writes in the container carries athanor's own identity, so git never looks up the host name for an email (ATH-10, ATH-36). Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

## Serving

### Configuration

**E1.** athanor reads and checks `servers` and `maxServers` on every run and every serve, before any Docker call: a server needs `argv` and `port`, may set `writable`, `memory`, `cpus`, `processes` and `dockerOptions` and nothing else, and no name is both a command and a server, while `maxServers` is set only in the machine configuration, is a positive whole number, and defaults to 2. An unknown server name lists the servers there are, and `athanor run` of a server's name exits 125 and says to start it with `athanor serve`. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E3.** Adding `servers` to the repo configuration, or `maxServers` to the machine configuration, changes nothing in the `docker run` call of `athanor run`. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

### The container

**E2.** With no Docker options, a server's `docker run` gets exactly this: the working tree bind-mounted read-only at the image's `WORKDIR`, one anonymous volume per writable folder, the bridge network, one port published on 127.0.0.1 (a free one Docker picks, or the one `--port` names), the limits, `--cap-drop ALL` with the six `--cap-add`, `no-new-privileges`, and no `-e`, `-v` or other mount. The boot script is the fixed text `SERVE_BOOT`, and a writable folder that is a link goes to Docker under its own path. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E13.** A server's Docker options follow athanor's defaults in the order repo, the server's own entry, machine, `--docker-option`, and come before athanor's label. The network, memory and dropped capabilities behave as in RN7. Test: [`serve.test.ts`](../../test/fast/serve.test.ts), [`cli.test.ts`](../../test/fast/cli.test.ts).

**E14.** `--name`, `--detach`, `--attach`, `--interactive`, `--tty`, `--rm`, `--restart`, `--pid`, an entry not in long form, and a `none` or `container:` network in force end a serve with exit 125 before any Docker call, naming the option and what to do. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E15.** A user's mount on `WORKDIR` or on a writable folder takes the place of athanor's; a user's published port joins athanor's, or takes its place when it is the same, and the 127.0.0.1 address is reported; on the host's network nothing is published and the server's own port is reported; the writable check runs as the user `--user` names. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E16.** A server that never starts, or whose port Docker never reports, names the Docker options in use without their values. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E17.** On a real Docker engine a server runs on a user's writable folder in place of the tree, with a second published port and another user, and one on the host's network answers on its own port. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

**E4.** Before it starts a server, `serve` exits 125 with outcome `error` and a next step, and makes no server container, for a `WORKDIR` that is empty, `/`, relative or holds a comma, a writable folder missing from the repo or a file there, a writable folder the image's user cannot write, a repo path with a comma, a `--port` outside 1 to 65535, and an engine off this machine, even with `allowRemoteDocker`. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

### Serving and ending

**E5.** Once the container prints its start marker and Docker reports the port on 127.0.0.1, `serve` reports `serving` with the URL `http://127.0.0.1:<port>/`; a port on any other address, with no Docker option that publishes one, or none within 30 seconds, ends it as `error` 125 with the container removed, and a signal at any point, before Docker has made the container included, ends it as `stopped` 130. With `--json`, stdout holds one `serving` line and then one `ended` line while the server's output goes to stderr, and every failure, a bad flag included, writes only an `ended` line with `message` and `next`. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E6.** A server that exits by itself ends `exited` with its own code, 0 included, a memory kill ends `memory` 137, and a `docker run` that fails before the marker ends `error` 125 with no `ranMs`; every end removes the container with `docker rm -f -v` and frees the server lock. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E10.** A serve that starts, serves and stops leaves the repo's files, its index and its git folder as they were, and leaves no scratch folder in the state folder. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

### Server locks and leftovers

**E7.** Each server holds its own server lock and container name, and no run slot, so a test run never waits for a server. With every lock held, `serve` exits 125 after one retry a second later, saying all the servers are in use; while a lock is held only for another serve's sweep it waits up to 30 seconds, and a signal ends that wait at once as `stopped` 130. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E8.** As it takes a lock, `serve` removes, with its volumes, the leftover container of each other lock within `maxServers` that is free, and leaves one whose lock is held; a container with a server's name and no `athanor.server` label stops the serve with exit 125 and stays. Test: [`serve.test.ts`](../../test/fast/serve.test.ts).

**E12.** On Linux, a serve whose caller is killed hard leaves no container behind once the next serve has started. The Windows case, where the container runs until the next serve's sweep, has no test. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

### Status and prune

**E9.** `status` reports the server limit and its source, each server lock's holder as it reports itself (pid, repo, name and host port), and each server container, an orphan when its lock is free, and removes nothing; a lock held for a sweep shows as held without the mark. `prune` keeps the image of any server container, however old its last use. Tests: [`serve.test.ts`](../../test/fast/serve.test.ts), [`slots.test.ts`](../../test/fast/slots.test.ts).

### On a real engine

**E11.** On a real Docker engine two servers run at once on different 127.0.0.1 ports and locks, a server cannot write the tree, its writable folder holds the image's content and not the host's, a host edit shows in the next answer, `--port` publishes on that host port, and a writable folder the image lacks or root made before `USER` is refused before `docker run`. A stopped server leaves no container and no volume. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

