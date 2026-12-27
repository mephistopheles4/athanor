# Glossary

- **Run.** One `athanor run`: settle the image, take a snapshot, wait for a
  slot, pipe the snapshot into a fresh container, run the test command there,
  and exit with its exit code (125 when the test ran but its outputs could not
  be copied).
- **Snapshot.** The work a run tests, as git sees it: a tree written from
  a copy of the index, with each tracked file at its working-tree content,
  staged or not, and files added with `git add -N`; or `HEAD`'s commit when the
  two hold the same files. With `--untracked` it also holds the untracked,
  non-ignored files. Files named with `--ignored` are added to it,
  even if git ignores them. It reaches the container as a tar stream on
  stdin, made with no git content filter in the archive step. With a base, the
  stream also carries the base's history, and inside the container HEAD is
  the host's HEAD commit, with the snapshot committed on top of it when the
  two differ.
- **Base.** A branch, remote-tracking branch or tag a run carries into the
  snapshot, named by `--base` or a command's `base`, so a check that compares
  the branch with it, such as `git merge-base origin/main HEAD`, answers in the
  container as on the host. What travels is every commit from the merge base
  onward, on both sides, with the files those commits hold; never a git
  setting, hook or remote (ADR 0032).
- **Archive step.** The `git archive` that turns the snapshot's or the build
  context's tree into a tar stream. It runs in athanor's own git folder, with
  no content filter and with its line endings, global attributes file and file
  modes pinned (ADR 0020). The git calls that make those trees come before it. Both
  use the host's git config.
- **Slot.** One of the machine's N places for a running container. A run holds
  slot n by holding its OS lock: the named pipe (Windows) or abstract socket
  (Linux) `athanor-slot-<n>`, or on macOS port 47300 + n on 127.0.0.1 (ADR
  0037). The OS frees it when the process ends, even after a hard kill.
- **Run file.** A live run's record in the state folder,
  `runs/<run id>.json`: its owner label, worktree, branch, command and
  arguments, phase, slot or place in the queue, and progress (output lines and
  bytes, the time of the last output). The run writes it at each phase and as a
  heartbeat every 5 seconds, and removes it when it ends. The slot lock's answer
  and the container's `athanor.run` label carry its id (ADR 0043).
- **Owner label.** `ATHANOR_OWNER`: who the caller is, such as a session's
  name. It goes in the run file and the `athanor.owner` label.
- **Phase.** Where a run has got: `config`, `image`, `snapshot`, `waiting`,
  `starting`, `running`, `copying` or `cleaning`.
- **Queue.** The runs waiting for a slot, in the order they started waiting.
  The earliest live waiter takes the next free slot (ADR 0043).
- **Live.** A run whose run file's heartbeat is under 15 seconds old, or that
  holds its slot. A waiter that is not live is passed over.
- **Run limit.** N, the most runs at once on the machine: `ATHANOR_MAX_RUNS`,
  else `maxRuns` in the machine configuration, else 2.
- **Orphan.** An athanor container whose slot is free, left by a caller that
  was killed hard. The next run on its slot removes it, the in-container
  timer ends it, and once a day a finished run removes stopped orphans on a
  local engine. A server container whose server lock is free is an orphan too:
  the next `serve` removes it while its lock number is within `maxServers`,
  daily post-run clean-up removes stopped ones, and `status` lists it and
  removes nothing.
- **Server.** An entry of `servers`: `argv`, a container `port`, and optionally
  `writable` folders and limits. `athanor serve <name>` runs it in a container
  with the working tree mounted read-only, a network, and its port published on
  127.0.0.1, until a signal or until it exits (ADR 0034).
- **Server lock.** One of the machine's `maxServers` places for a server. A
  server holds lock n by holding its OS lock, `athanor-server-<n>` or on macOS
  port 47400 + n, by the same mechanism as a slot, and holds no run slot. Its holder answers with its pid,
  start time, repo folder name, limit, name and, once known, host port.
- **Writable folder.** A path in a server's `writable` list. The server gets a
  fresh anonymous volume at that path on every start, seeded from the image's
  content there; the folder must exist on the host and in the image.
- **Image tag.** `athanor:<32 hex>`, the first 32 hex digits of a SHA-256 over
  a format version, the id of the build context's git tree and the Dockerfile's
  path in it. The same files and path
  give the same tag in every clone and worktree.
- **State folder.** `.athanor` in the home folder, or `ATHANOR_HOME`. It holds
  the machine configuration, the image last-use marks, `last-prune` (when daily
  post-run clean-up last ran), temporary indexes and per-run object folders,
  and with a base a run's pack of the base's history. Run output is never
  written there.
- **Machine configuration.** The optional `config.json` in the state folder:
  the run limit, default per-run limits, their ceilings, the copy-out size cap,
  and the default age (`pruneDays`) for `prune` and daily post-run clean-up.
- **Repo configuration.** What the repo sets for athanor: the `athanor.json`
  file at the repo root, or the `athanor` key in its `package.json`, never
  both. A run with both exits 125.
- **Outside configuration.** A file named by `--config` or `ATHANOR_CONFIG`,
  read instead of the repo configuration (ADR 0039).
- **Configuration folder.** The outside configuration's folder (the
  configuration side), where its `{ "config": … }` paths start.
- **Run configuration.** What a run needs from the repo or outside configuration
  and the machine configuration: the build settings, the command, the limits,
  the time limit, the command's outputs, the copy-out size cap
  (`maxOutputMegabytes`, machine only) and the Docker endpoint settings
  (`allowPlainTcp` and `allowRemoteDocker`, machine only). A command's own
  limits come before the configuration's and the machine's.
  Its paths are checked to stay inside allowed folders, its limits are held
  to the machine's ceilings where the machine configuration sets them, and
  each value keeps the file it came from, so a message names the file to fix.
  One table says which keys a repo may set and which only the machine may set.
- **Container settings.** What reaches the container, worked out from the run
  configuration, the slot, the image tag and the test command: the
  `docker run` options, the boot script and the command after it. They hold
  the rules of ADR 0016 and ADR 0046, which cover the test run and not the
  image build: Docker's default bridge network, no new privileges, no mounts,
  only six capabilities (`--cap-drop ALL`, then six `--cap-add`).
  athanor sets no environment variable but `ATHANOR_GRACE_LIMIT`; the Docker
  client adds its own proxy settings. The user's Docker options come after
  these defaults and win over them (ADR 0051).
- **Container run.** Starting the container from its settings, piping the
  snapshot in, ending it on an interrupt or at the time limit, finding the
  boot marker, and reading how it ended into the run's outcome.
- **Boot script.** The short `sh` script that unpacks the snapshot in the
  container, prints the work line and the boot marker, and runs the test
  command. With a base, one of two fixed variants, by the repo's git object
  format, also puts the base's history into the container's repository.
- **Work line.** The line `athanor-work <path>` the boot script prints on
  stderr just before the boot marker, naming the work folder. The run strips it
  and, with `--output`, copies from that folder (ADR 0023).
- **Named command.** An entry of `commands`: an argument array, or an object
  with `argv` and optionally `args`, `outputs`, limits of its own (ADR 0023)
  and a `base` (ADR 0032).
- **Outputs.** The paths a named command declares, relative to the work folder
  in the container, for copy-out.
- **Copy-out.** With `--output <dir>`, copying a command's outputs from the
  stopped container into a new folder on the host, by the container's ID, after
  a test that passed, failed or hit the memory limit. athanor reads the tar itself, checks every name it writes
  and caps size, entries and time (ADR 0023, ADR 0050).
- **Boot marker.** The line `athanor-boot-ok` the boot script prints on stderr
  just before the test command. Without it the test never started, and the
  outcome is `error`.
