# Serve modules

The README's [Serving a dev server](../../../README.md#serving-a-dev-server)
is the user's guide, and [the threat model](../../threat-model.md) owns what
each crossing risks. The code defines runtime behaviour. Paths below are
under `src/` unless they say otherwise.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Serve core | [`serve.ts`](../../../src/serve.ts) | Runs one serve from start to end: reads the configuration, checks the engine, settles the image, checks `WORKDIR` and each writable folder, takes a server lock and sweeps, starts the container, waits for the marker and the published port, and reads the outcome. Removes the container and frees the lock on every path after `docker run` starts. Prints nothing and handles no signal. |
| Server container settings | [`serve-settings.ts`](../../../src/serve-settings.ts) | Makes the server's `docker run` arguments, the fixed boot script `SERVE_BOOT`, the container name, and the writable check's container. Takes the six capabilities and ten proxy names from [`container-settings.ts`](../../../src/container-settings.ts), which belongs to [run](../run/03-modules.md) and does not change for `serve`. |
| Server Docker calls | the servers section of [`docker.ts`](../../../src/docker.ts), and `prepareDocker`'s local-only check | Reads the image's `WORKDIR`, runs the writable check, asks `docker port`, clears a labelled leftover and refuses an unlabelled one, removes a container with `-f -v`, and lists server containers. The rest of the file, the engine and builder checks included, belongs to [run](../run/03-modules.md). |
| Server locks | `tryServerLock`, `askServer` and the server answer in [`slots.ts`](../../../src/slots.ts) | Holds server lock n once, without waiting, and asks a holder for its answer: pid, start time, repo folder name, limit, name, and once known the host port and the `sweep` mark. The OS lock itself, and run slots, belong to [machine](../machine/03-modules.md). |
| The `serve` command | the serve parts of [`cli.ts`](../../../src/cli.ts) | Parses `serve <name>` with `--port`, `--json` and `--config`, turns the stop signals into the abort, prints the `serving` line and the end line, writes the `serving` and `ended` JSON lines, and prints `NEXT:`. A bad flag with `--json` writes only an `ended` line. |
| Servers in status and prune | the server parts of `status` and `prune` in [`index.ts`](../../../src/index.ts), and of `statusLines` in [`cli.ts`](../../../src/cli.ts) | Reports the server limit, each lock's holder and each server container, an orphan when its lock is free; keeps the image of any server container from `prune`. `status`, `prune` and their output belong to [machine](../machine/03-modules.md). |

Reading and checking `servers` and `maxServers`, a server's limits against
the machine ceilings, and `--config` belong to
[configuration](../configuration/03-modules.md), in
[`run-config.ts`](../../../src/run-config.ts). The build context and the
image that `serve` shares with `athanor run` belong to
[snapshot](../snapshot/03-modules.md) ([`git.ts`](../../../src/git.ts)) and
[run](../run/03-modules.md) ([`image.ts`](../../../src/image.ts)). The
marker filter is run's, in [`container-run.ts`](../../../src/container-run.ts).

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| Caller and `serve` | The server's name, `--port`, `--json`, `--config`, the stop signals; back, the server's output, athanor's lines on stderr, and with `--json` the `serving` and `ended` lines. Any local program or agent session that can start athanor. | [Scope](../../threat-model.md#scope): the machine |
| `serve` and the engine | The image tag, the server's `argv`, its limits, the working tree as a read-only bind mount at `WORKDIR`, one anonymous volume per writable folder, and the ten proxy names set empty. The engine must be on this machine, whatever `allowRemoteDocker` says. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| The writable check and the engine | The image tag and the writable paths, in a container with no mount and `--network none`; back, the paths the image's user cannot write. | [The Docker engine and builder](../../threat-model.md#the-docker-engine-and-builder) |
| The server and the network | Outbound access on Docker's default bridge network, and one port published on 127.0.0.1, which any program on this machine and any container on that network can reach. | [What athanor exposes on the network](../../threat-model.md#what-athanor-exposes-on-the-network) · [Scope](../../threat-model.md#scope): a repo's own code |
| A server lock's holder and whoever asks | The holder's answer: pid, start time, repo folder name, limit, server name and host port, on the Windows pipe, the Linux abstract socket or a macOS loopback port. | [What athanor exposes on the network](../../threat-model.md#what-athanor-exposes-on-the-network) |
| Serve and machine | `status` asks each server lock and lists the server containers; `prune` reads which images they use. | [machine modules](../machine/03-modules.md) |
| Serve and configuration | The server's entry, the machine's `maxServers` and ceilings, and an outside configuration's source line. | [configuration modules](../configuration/03-modules.md) |
