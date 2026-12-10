# Configuration philosophy

The configuration part reads what a run or a server needs to know and checks
it before anything else happens. It serves three people. A repo's owner says
what the tests need: the Dockerfile, the build context, the named commands and
their limits. The machine's owner says how much any run may take. Someone who
tries athanor on a repo they can't change writes an outside configuration
instead. The part turns those files, the flags and a few environment variables
into one run configuration, or refuses with exit 125 before any Docker call.
It does not build the image, take the snapshot or hold a slot: the snapshot,
run and machine parts do.

The driver is athanor's own: many sessions share one machine, each runs its
repo's tests, and the machine stays usable. So a repo says what its tests
need, and the machine has the last word on how much that may be.

- **The machine has the last word.** A repo's limits, and a command's own, are
  held to the machine's ceilings. `maxMemory`, `maxTimeoutMinutes` and
  `maxProcesses` have defaults; `maxCpus` has none, and a run with no `cpus`
  has no CPU limit. [Ceilings](../../adr/0009-machine-configuration-and-ceilings.md) ·
  [CPUs](../../adr/0017-no-cpu-limit-unless-one-is-configured.md) ·
  [Processes](../../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md)
- **Some keys are the machine's alone.** A repo can't set the run limit, the
  ceilings, the copy-out cap, or `allowPlainTcp` and `allowRemoteDocker`, so it
  can't open an engine off this machine for itself.
  [Plain tcp](../../adr/0013-plain-tcp-refused-by-default.md) ·
  [Engine off this machine](../../adr/0021-docker-off-this-machine-refused-by-default.md)
- **One configuration, never two.** A repo keeps its configuration in
  `athanor.json` or under the `athanor` key in `package.json`, not both. An
  outside configuration replaces it whole; the two are never merged.
  [Set up a repo](../../../README.md#set-up-a-repo) ·
  [Outside configuration](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)
- **A command is an argument array.** A string is refused, because athanor
  never uses a shell. A command takes arguments from the command line only when
  it says `"args": true`. [No shell](../../adr/0002-no-shell.md) ·
  [Named commands](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md)
- **Paths stay in their folder.** A repo path must stay inside the repo after
  links; a configuration-side path must stay inside the configuration folder
  and never pass through `.git`. The checks that a repo's configuration file is
  a regular file with one link were cut.
  [Cut guards](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)
- **An outside configuration trades a guard for reach.** The owner chose any
  file, anywhere, with no git. A configuration-side context sends every file
  in its folder but `.git` to a build that has the network, where a repo
  configuration sends only tracked files. The flag wins over the repo's own
  configuration; making that a refusal later would change the public
  interface. [Second source of build files](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

Every refusal names the file and key to fix, and says what to do next on a
`NEXT:` line. The core reports; only the CLI prints and sets the exit code.
[Core and CLI](../../adr/0003-core-and-thin-cli.md) ·
[Refusals rule](../../../AGENTS.md#rules-for-changes)
