# Run philosophy

The run part is what `athanor run` does once the test image and the snapshot
exist and a slot is held. It starts a fresh container, pipes the snapshot in,
runs the test command, ends the container at the time limit or on an
interrupt, copies declared outputs out, removes the container, and hands back
one result with one exit code. Other parts make the snapshot and the image
(`snapshot`), read the configuration (`configuration`) and keep the slots, the
queue, the run files and the Docker engine checks (`machine`).

It serves a person or an agent session that runs its tests through athanor and
acts on what comes back: an exit code, a line that says what happened, and with
`--json` one object a program can read. The driver is many sessions testing at
once on one machine without their runs colliding on a port or a file, and
without a run reaching the host it came from.

- **The container gets nothing from the host** but the snapshot on stdin and
  `ATHANOR_GRACE_LIMIT`: no network, no mount, no socket and no host
  environment value. The ten proxy names are set empty so the Docker client's
  proxy settings stay out.
  [Nothing from the host](../../adr/0016-the-container-keeps-six-capabilities.md)
- **It keeps six capabilities.** The container drops every Linux capability and
  adds back six, so a capability a later Docker adds to its defaults never
  arrives. A test that needs one of the eight capabilities Docker grants by
  default and athanor drops fails with a permission error, and no key gives
  one back.
  [Six capabilities](../../adr/0016-the-container-keeps-six-capabilities.md)
- **It isolates parallel runs; it is not a sandbox.** The repo's own tests are
  trusted. The controls keep runs apart and the machine usable, and the
  [README](../../../README.md#what-athanor-doesnt-protect-you-from) says what
  that leaves open. [Not a sandbox](../../adr/0033-athanor-isolates-parallel-runs-not-a-hostile-repo.md)
- **Limits are always on, except CPU.** Memory, processes and time have
  defaults and machine ceilings. A run gets a CPU limit only when one is
  configured, so a suite can use the whole engine.
  [CPU](../../adr/0017-no-cpu-limit-unless-one-is-configured.md) ·
  [Processes](../../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md)
- **A memory kill is never a clean pass.** Docker cannot say which process the
  memory limit killed, so any kill makes the outcome `memory`, and the result
  keeps the container's own exit beside it.
  [OOMKilled](../../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md)
- **Outputs come back only through a checked copy.** The container chose every
  name and byte, so athanor reads the tar itself and refuses rather than
  repairs. It checks names and types, never content.
  [Outputs](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) ·
  [What was cut](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)
- **No shell, and a core that never prints.** Every program starts from an
  argument array, the test command included. The core returns a result; only
  the CLI prints, handles signals and sets the exit code.
  [No shell](../../adr/0002-no-shell.md) ·
  [Core and CLI](../../adr/0003-core-and-thin-cli.md)

The trade-offs the owner accepts: a test that needs the network fails, and a
browser needs `--no-sandbox` under Docker's default seccomp profile. A run
whose process limit is hit gets no outcome of its own, since Docker sets no
flag for it. The proxy list is fixed, so a proxy name a later Docker client
adds reaches the container until the list is updated
([threat model](../../threat-model.md#the-docker-engine-and-builder)).
