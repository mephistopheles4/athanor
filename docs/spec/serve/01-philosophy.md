# Serve philosophy

`athanor serve <name>` runs a repo's dev server in a container, so that an
agent or a person can open it in a browser and see an edit on the host show
up. It serves the people and agents who already test the repo with
`athanor run`, often several sessions on one machine, each in its own
worktree. It uses the same image as the tests, built from the same files, and
it never changes the working tree. It does not run tests, keep a server up in
the background, or stand between the server and the network: the server is
the repo's own code.

The driver is several servers on one machine at once, one per worktree, with
no clash of ports or files and no more reach into the host than a dev server
needs. A `run` container gets a snapshot and no network; a server gets three
things more, the live working tree, a network and one published port, and
nothing else.

- **A foreground command.** `serve` runs until a signal or until the server
  exits, then removes its container and that container's volumes. There is
  no daemon, no detached mode and no `stop` subcommand.
  [ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)
- **The tree is read, never written.** The whole working tree is mounted
  read-only, so two servers of one tree never write the same files. A server
  writes only its `writable` folders, each a fresh volume seeded from the
  image. athanor makes no folder in the repo; it says which to make.
  [ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) ·
  [ADR 0007](../../adr/0007-snapshots-never-write-the-repo.md)
- **One port, on this machine.** The port is published on 127.0.0.1 alone,
  and `serve` refuses an engine off this machine even with
  `allowRemoteDocker`, since a bind mount and 127.0.0.1 both belong to the
  engine's machine.
  [ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) ·
  [ADR 0021](../../adr/0021-docker-off-this-machine-refused-by-default.md)
- **Run's container controls stay.** The dropped capabilities with six back,
  `no-new-privileges`, the limits and the proxy blanks are the same as a
  run's. A server has no time limit.
  [ADR 0016](../../adr/0016-the-container-keeps-six-capabilities.md) ·
  [ADR 0038](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)
- **Servers have their own limit.** Each server holds a server lock, up to
  `maxServers`, and no run slot, so a server never makes a test run wait. A
  full machine refuses at once instead of queueing.
  [ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) ·
  [ADR 0004](../../adr/0004-the-os-lock.md)
- **Not a sandbox.** The server has outbound network access and reads every
  file in the tree, `.git` and ignored files included. athanor isolates
  parallel work; it does not contain a hostile repo.
  [ADR 0033](../../adr/0033-athanor-isolates-parallel-runs-not-a-hostile-repo.md)

The owner accepts these costs. On a Linux engine before 28.0, and from any
other container on Docker's default bridge network, the loopback port can be
reached; athanor does not check the engine's version
([the accepted classes](../../threat-model.md#accepted-threat-classes)). A
hard kill of the caller on Windows leaves the container running until the
next `serve` sweeps it. On Docker Desktop for Windows a host edit wakes no
file watcher in the container, so the dev server must poll, and each start
copies the image's content into every writable volume, so a large
`node_modules` slows the start. The README's
[Serving a dev server](../../../README.md#serving-a-dev-server) says what a
user does about each.
