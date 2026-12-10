# Serve design patterns

<!-- toc -->

- [One file says what reaches the container](#one-file-says-what-reaches-the-container)
- [Every check comes before the container](#every-check-comes-before-the-container)
- [A short-lived container asks the image](#a-short-lived-container-asks-the-image)
- [A server lock is a slot lock of another kind](#a-server-lock-is-a-slot-lock-of-another-kind)
- [The sweep happens on the way in](#the-sweep-happens-on-the-way-in)
- [The container's input is its lifeline](#the-containers-input-is-its-lifeline)
- [Ready means the marker, then the published port](#ready-means-the-marker-then-the-published-port)
- [One outcome, one exit code](#one-outcome-one-exit-code)
- [The core reports, the CLI prints](#the-core-reports-the-cli-prints)

<!-- /toc -->

## One file says what reaches the container

[`src/serve-settings.ts`](../../../src/serve-settings.ts) is the only place
that makes a server container's `docker run` arguments, and the only place
that makes the writable check's. Each is an argument array, started with no
shell. The capability list and the ten proxy names come from run's
[`src/container-settings.ts`](../../../src/container-settings.ts), which
`serve` does not change. Nothing from the configuration or the host is put
into the boot script: the server's `argv` goes after it as `$@`, and the
paths go in as `--mount` values. A repo path or `WORKDIR` holding a comma, a
double quote or a control character is refused, since `--mount` cannot carry
one.
[ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) ·
[ADR 0002](../../adr/0002-no-shell.md)

## Every check comes before the container

`serve` checks in order: the flags, the configuration, the engine (local
only), the image, its `WORKDIR`, each writable folder on the host and then in
the image, and the characters of both mount paths. Only then does it take a
server lock and start the server. Each refusal is exit 125 with outcome
`error`, a message and a `NEXT:` step, and no server container is made. The
messages name the path at fault and how to fix it, such as `mkdir -p` for a
missing folder or a `RUN mkdir -p` line after `USER` for one the image's user
cannot write. [Every refusal names its way out](../../../AGENTS.md#rules-for-changes)

## A short-lived container asks the image

Whether the image has each writable folder as a folder its own user can
write is asked of the image itself, by a second container that runs one fixed
`sh` loop and prints the paths that fail. It has no mount and
`--network none`, and keeps the same capabilities, limits and proxy blanks as
the server. A volume on a folder the image lacks would start owned by root,
so the check runs before `docker run`.
[ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## A server lock is a slot lock of another kind

A server holds lock n as a run holds slot n: the OS lock
`athanor-server-<n>`, a named pipe on Windows, an abstract socket on Linux,
and port 47400 + n on 127.0.0.1 on macOS. The OS frees it when the process
ends, even after a hard kill. The holder builds its answer when asked, so the
host port joins the answer once Docker reports it. The lock also names the
container, `athanor-server-<n>`, which carries the label `athanor.server=<n>`.
[ADR 0004](../../adr/0004-the-os-lock.md) ·
[ADR 0037](../../adr/0037-the-macos-lock-is-a-loopback-port.md)

## The sweep happens on the way in

As it looks for a free lock, `serve` takes each other free lock within
`maxServers` for a moment, marks it `sweep` in its answer, removes that
lock's leftover container with its volumes, and lets the lock go. A container
whose lock is held is left alone. A container with a server's name and no
`athanor.server` label is never removed: `serve` stops and says to remove it
by hand. When every lock is held and one is held for a sweep, `serve` asks
again every quarter second for up to 30 seconds; otherwise it tries once more
after a second. `status` reports leftovers and removes nothing.
[ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## The container's input is its lifeline

The container's stdin is a pipe that athanor keeps open and never writes. The
fixed boot script saves it on descriptor 3, starts a background line that
reads it to its end, then runs the server with `/dev/null` as stdin. When the
caller dies, or a signal makes athanor close the pipe, that line sends
`kill -TERM -1`, waits 5 seconds and sends `kill -KILL -1`. The words are the
ones both dash and busybox take. On Windows a hard kill of the caller leaves
the container running, so the sweep is the fallback.
[ADR 0034](../../adr/0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md)

## Ready means the marker, then the published port

The boot script prints `athanor-boot-ok` on stderr before the server, and
`serve` strips it from the output. Once it has come, `serve` asks
`docker port` until Docker reports an address, for up to 30 seconds. An
address other than 127.0.0.1 removes the container and ends the serve. Only
then does `serve` report `serving` with the URL. That means the port is
published, not that the server listens yet.

## One outcome, one exit code

Every serve ends in one of four outcomes: `stopped` (130) for a signal, which
wins over the server's own exit; `exited` with the server's own code, 0
included; `memory` (137) when Docker reports the memory limit killed a
process; and `error` (125) when athanor could not serve. `ranMs` is there
only when the start marker came. From the moment `docker run` starts, every
path removes the container with `docker rm -f -v` and then frees the lock.
[ADR 0030](../../adr/0030-oomkilled-means-some-process-was-killed-not-the-test.md)

## The core reports, the CLI prints

[`serve()`](../../../src/serve.ts) prints nothing, sets no exit code and
handles no signal. It takes an abort signal, calls `onProgress` and
`onServing`, passes the server's output to the sinks it is given, and returns
a result. [`src/cli.ts`](../../../src/cli.ts) turns SIGINT, SIGTERM, SIGHUP
(and SIGBREAK on Windows) into the abort, prints the `serving` and end lines
on stderr, and with `--json` writes the `serving` and `ended` lines on stdout
and sends the server's output to stderr.
[ADR 0003](../../adr/0003-core-and-thin-cli.md)
