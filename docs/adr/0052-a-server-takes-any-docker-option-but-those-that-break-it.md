# 0052. A server takes any Docker option but those that break it

Date: 2026-12-27 · Status: accepted, on the owner's merge · Supersedes in part: 0034 (the fixed container and the ten proxy blanks) and 0051 ("`athanor serve` takes none") · Source: ATH-53, the owner's words of 2026-12-27, relayed by the lead session

ADR 0051 let a test run take any Docker option and left `athanor serve` out. A
dev server that needed another capability or `sudo` could not run at all, and
behind a proxy it had no way to the internet.

**Decision.** `athanor serve` takes `dockerOptions` and `--docker-option`
through the same code as a run.

- **An entry has a list too.** `commands.<name>.dockerOptions` and
  `servers.<name>.dockerOptions` sit beside the repo's list, as `memory` does. A
  repo can turn the network off for its tests and keep it for its server. The
  order is athanor's defaults, the repo's list, the entry's, the machine's, the
  command line's.
- **Eight options are refused**, exit 125: a run's seven, and `--attach`,
  because athanor waits with no end for a start line it can't see.
  `src/serve-settings.ts` holds the reason for each.
- **A network without a port is refused**: `none` or `container:<name>`, when it
  is the one in force. A server nobody can reach does not work.
- **The user's own choice takes the place of athanor's.** Docker refuses two
  mounts on one folder, so athanor leaves out its own mount of the tree, or its
  volume, where the user mounts something. A published port adds to athanor's on
  127.0.0.1, or takes its place when both are the same, which Docker also refuses. On `--network=host` Docker publishes nothing, so athanor reports the
  server's own port. The check of the writable folders runs as the user
  `--user` names.
- **The ten proxy blanks go.** A server gets the Docker client's proxy settings,
  as a run does.

**What it costs.** A repo can make the working tree writable to its dev server,
open the server's port to the local network, or give it a folder of the machine.
A proxy password reaches the server and sits in the engine's record of its
container. athanor 0.5.0 and older refuse the new keys.

**The public interface** gains a flag on `serve` and a key on an entry, so
neither `schema` nor the major version moves.

**Rollback.** Revert the change; ADR 0034 is whole again.
