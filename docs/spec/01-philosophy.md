# athanor philosophy

athanor runs a repo's tests on its tracked files, uncommitted edits included,
in a fresh Docker container, and limits how many runs go at once on the
machine. `athanor serve` runs the repo's dev server in a container of its own.

It serves a person, or a lead session, with several agent sessions testing at
once on one computer, each in its own worktree and often with nothing
committed. Each acts on an exit code, a result line, and with `--json` one
object. It also serves the repo's owner, who says what the tests need, and the
machine's owner, who says how much any run may take.

The driver is many sessions on one machine, with no service to install, whose
runs never collide on a port or a file and never reach the host. athanor
starts tests on its users' machines, so it keeps trust cheap: few packages, no
shell, and no live version the owner hasn't approved.

The owner relies on these limits:

- **It is a queue for test runs, not a sandbox.** It keeps parallel runs from
  colliding. The repo's own tests and
  dev server are trusted, and athanor guards against no attacker on the
  owner's own machine.
  [ADR 0033](../adr/0033-athanor-isolates-parallel-runs-not-a-hostile-repo.md) ·
  [ADR 0038](../adr/0038-guards-against-the-owners-own-machine-are-cut.md)
- **athanor gives the test container nothing from the host** but the snapshot
  on stdin and `ATHANOR_GRACE_LIMIT`: no mount, socket or host environment
  value. The container has Docker's default bridge network, so a test can
  reach the internet, this machine, its local network and other containers
  there. It drops every
  capability and adds back six, so a capability a later Docker adds never
  arrives. These are defaults: the repo, the machine and the command line can
  give any Docker option but seven that break a run.
  [ADR 0051](../adr/0051-a-run-takes-any-docker-option-but-seven.md) ·
  [ADR 0016](../adr/0016-the-container-keeps-six-capabilities.md) ·
  [ADR 0046](../adr/0046-a-test-run-has-the-network.md)
- **The repo is never written.** The git calls that record the work use a copy
  of the index and a per-run object folder. They take the host's git settings,
  so a host clean filter, such as Git LFS's, can still write in the repo's git
  folder. [ADR 0007](../adr/0007-snapshots-never-write-the-repo.md) ·
  [ADR 0042](../adr/0042-a-snapshots-git-calls-take-the-hosts-git-settings.md)
- **The build gets exactly the hashed set.** The image tag is a hash of the
  git tree of the tracked files under `context` and each `inputs` file, so the
  same files give the same tag in every clone. The tag is a cache key and no
  control. Every tar stream comes from `git archive` with no content filter.
  [ADR 0006](../adr/0006-the-image-is-built-from-the-hashed-set.md) ·
  [ADR 0010](../adr/0010-inputs-keep-their-repo-relative-path.md) ·
  [ADR 0020](../adr/0020-the-archive-step-carries-the-tree-as-committed.md)
- **A base rides in the snapshot.** It carries every commit from the merge
  base onward and none of the repo's settings, hooks or remotes. athanor never
  fetches. [ADR 0032](../adr/0032-a-named-base-rides-in-the-snapshot.md)
- **The machine has the last word.** A repo's limits are held to the machine's
  ceilings, and a repo can't set the run limit, the ceilings, the copy-out cap
  or the two Docker opt-outs. Memory, processes and time always have a limit;
  CPU has one only when configured.
  [ADR 0009](../adr/0009-machine-configuration-and-ceilings.md) ·
  [ADR 0017](../adr/0017-no-cpu-limit-unless-one-is-configured.md) ·
  [ADR 0028](../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md)
- **One configuration, never two.** An outside configuration replaces the
  repo's whole, and trades a guard for reach: a configuration-side context
  sends every file in its folder but `.git` to a build that has the network.
  [ADR 0039](../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)
- **No shell, and a core that never prints.** Every program starts from an
  argument array, the test command included. The core returns a result; only
  the CLI prints, handles signals and sets the exit code. Every refusal names
  its way out. [ADR 0002](../adr/0002-no-shell.md) ·
  [ADR 0003](../adr/0003-core-and-thin-cli.md)
- **A memory kill is never a clean pass.** Docker cannot say which process the
  limit killed, so any kill makes the outcome `memory`.
  [ADR 0030](../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md)
- **Outputs come back only through a checked copy.** athanor reads the tar
  itself, checks names and types, never content, and refuses rather than
  repairs.
  [ADR 0023](../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)
- **The OS holds the slot, and slots go in arrival order.** The OS frees a
  lock when its process ends, even after a hard kill. A run that gives up
  waiting exits 75 with outcome `busy`.
  [ADR 0004](../adr/0004-the-os-lock.md) ·
  [ADR 0037](../adr/0037-the-macos-lock-is-a-loopback-port.md) ·
  [ADR 0043](../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)
- **Details stay where their reach allows.** The lock's answer holds a random
  run id, labels hold no path, branch or argument, and the run file holds the
  rest. `status` flags a dead caller or a leftover container and removes
  nothing; after a finished run on a local engine, at most once a day, athanor
  cleans up its own stopped orphan containers and old images past `pruneDays`
  within a 5-second ceiling.
  [ADR 0043](../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md) ·
  [ADR 0049](../adr/0049-athanor-cleans-up-old-images-and-stopped-containers-after-a-run.md)
- **Docker on this machine, unless the machine says otherwise.** A run refuses
  an engine or builder off this machine, and plain tcp, unless the machine
  configuration allows it. `serve` refuses an engine off this machine even
  then.
  [ADR 0021](../adr/0021-docker-off-this-machine-refused-by-default.md) ·
  [ADR 0013](../adr/0013-plain-tcp-refused-by-default.md)
- **A server reads the tree and writes only its volumes.** `serve` runs in the
  foreground, mounts the working tree read-only, publishes one port on
  127.0.0.1, and holds a server lock instead of a slot, so it never makes a
  test wait.
  [ADR 0034](../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)
- **Node's own modules, built before every use.** No runtime dependencies, no
  install scripts, and every tier and pack builds `dist/` first. The floor,
  Node 24, is tested on every platform.
  [ADR 0001](../adr/0001-no-runtime-dependencies.md) ·
  [ADR 0018](../adr/0018-typescript-compiled-to-dist-with-install-scripts-off.md) ·
  [ADR 0040](../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)
- **An agent's fast runs go through athanor.** A hook refuses an agent's host
  fast run while athanor is installed, and fails open.
  [ADR 0024](../adr/0024-a-hook-holds-agent-fast-runs-to-athanor.md)
- **A version goes live on npm only on the owner's approval.** The owner's
  merge of the release pull request makes the tag and the GitHub release, and
  starts a workflow that only stages; the owner's npm two-factor approval makes
  the version live. Tags are fixed.
  [ADR 0019](../adr/0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md) ·
  [ADR 0035](../adr/0035-a-tag-starts-staging.md) ·
  [ADR 0031](../adr/0031-every-tag-is-fixed-and-a-release-is-read-as-a-draft.md) ·
  [ADR 0045](../adr/0045-merging-the-release-pull-request-is-the-release.md)

The owner accepts these costs, and the README's
[What athanor doesn't protect you from](../../README.md#what-athanor-doesnt-protect-you-from)
says what a user can do about each:

- **A test can't have what the container lacks.** A test that needs one
  of the eight default capabilities athanor drops fails; a browser needs
  `--no-sandbox`.
  [Engine boundary](../threat-model.md#the-docker-engine-and-builder)
- **A test can reach real services.** One that forgets to fake a service calls
  the real one, as on the host, and a hijacked package can send the snapshot
  out during a test. The image build could already send out the files it gets.
  [Scope](../threat-model.md#scope)
- **The engine sees what the snapshot carries:** uncommitted work, with
  `--untracked` every file git doesn't ignore, with `--ignored` the files the
  person names, and with a base deleted files
  and other people's names and emails. [Secrets](../../README.md#secrets)
- **The machine is out of scope.** Another local program can take a slot's
  name, fake what `status` shows or read a run file. Runs in different state
  folders, and an older athanor, take no part in the queue.
  [Scope](../threat-model.md#scope)
- **A server's port can be reached** on a Linux engine before 28.0 and from
  other containers on Docker's default bridge. On Docker Desktop for Windows a
  host edit wakes no file watcher.
  [Serving a dev server](../../README.md#serving-a-dev-server)
- **The repo's own checks catch only honest mistakes.** The controls that hold sit
  outside the repo: the rulesets, the `npm` environment and the owner's
  approval. No check sees a hijacked compiler.
  [Release and CI](../threat-model.md#release-and-ci)
