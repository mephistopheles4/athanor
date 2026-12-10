# Run claims

Each claim names the tests titled by its id, or how it is checked without one.

## Running the test

**C1.** A run builds the test image when it is missing, streams the test's stdout and stderr to the caller as written, and exits with the test command's exit code: outcome `pass` on 0 and `fail` on any other. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C16.** The test command reaches the container as the same literal arguments, shell characters, quotes and spaces included, after `sh -c <boot script> athanor`. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**D1.** Every boot script, the two base variants included, starts its in-container timer as `kill -KILL -1`, words that both dash and busybox read as a signal to every process. Test: [`toolchain.test.ts`](../../../test/fast/toolchain.test.ts).

## What reaches the container

**C19.** The test's `docker run` options are one fixed list: `-i --init --pull never --log-driver none`, the slot's container name and labels, `--network none`, the limits, `no-new-privileges`, the capability options and the `-e` values. No host environment value, host folder or socket reaches the container. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**P2.** The only `-e` values are `ATHANOR_GRACE_LIMIT` and the ten proxy names, each written `-e NAME=` with an empty value and never the bare `-e NAME`, which would copy the host's value in. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**P1.** Proxy settings in the Docker client's configuration, a password among them, do not reach the test: in the container each of the ten proxy names is set and empty, and the test sees the same variable names as with no proxy settings. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**U1.** With no `cpus` in the configuration and no `maxCpus` on the machine, `docker run` gets no `--cpus` option. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**U6.** On a real engine, such a run's container has no CPU limit. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C7.** On a real engine, the container gets the memory limit as both its memory and its memory-swap (2g by default), the process limit (1024 by default), `no-new-privileges`, network `none` and no bind mount. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C6.** Inside a run's container a host name does not resolve and a raw IP address cannot be reached. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**K1.** `docker run` gets `--cap-drop ALL` and then `--cap-add` for exactly `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `KILL`, `SETUID` and `SETGID`, right after `no-new-privileges` and before the first `-e`, with no other capability option and no `--privileged`. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**K2.** In a real container the test's bounding and effective capability sets are exactly those six. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**N6.** A command's own `processes` value, under a raised `maxProcesses`, reaches the real container as its process limit. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

## The time limit, interrupts and cleanup

**C11.** At the time limit the host removes the container and the run ends with outcome `timeout`, exit 124. A second timer inside the container, at the limit plus 60 seconds of grace, ends every process there, so a container whose caller was killed hard ends by itself. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**K4.** The in-container timer also ends a test that switched to another user after its caller was killed hard. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C12.** An interrupt (`SIGINT`, `SIGTERM` or `SIGHUP` to the CLI, `SIGBREAK` too on Windows, or the core's abort signal) removes the container, frees the slot and ends the run within seconds with outcome `interrupted`, exit 130; an interrupt during the image build ends it the same way and starts no container. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C10.** A run removes a leftover athanor container on its slot before it starts its own, so a caller killed hard frees its slot and the next run on that slot clears what it left. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

## How a run ends

**C25.** A run passes only when the whole snapshot was unpacked and the test ran: a failed unpack, a `docker run` that fails before the test, an image that never prints the boot marker, a failed `docker inspect`, or a `git archive` that fails part way each end with outcome `error`, exit 125, and a test that itself exits 125 is `fail`. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**V1.** When the memory limit killed any process in the container, the run ends with outcome `memory`, exit 137, and `containerExitCode` holds the container's own exit: 137 when the test itself was killed, and otherwise the test's exit after another process was killed. No `pass`, `fail` or `timeout` result has `containerExitCode`. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**V2.** After a memory run, the result line says "the test exited N, but the memory limit killed a process in the container" when the container's exit N is not 137, and "the memory limit ended the run" when it is. Test: [`cli.test.ts`](../../../test/fast/cli.test.ts).

**N9.** A test that hits its process limit ends with its own exit code and outcome `fail`, never `memory` or `error`. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

## Outputs

**M10.** A command whose `outputs` is not a list of plain relative paths ends the run with exit 125 before any Docker call, and the message names `commands.<name>.outputs`. Refused are an absolute path, a drive, a backslash, an empty, `.` or `..` part, `.git` in any case, a colon, a Windows device name, a trailing dot, a control or format character, and two entries that are equal, nested or differ only in case. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M11.** A bad `--output` ends the run with exit 125 before any Docker call and creates nothing: a command with no outputs or the `--` form, a path that exists (a dangling link included), a missing parent, a folder named `.git` or one inside a `.git` folder, or no folder after the flag. `maxOutputMegabytes` is a machine-only key, and a bad value of it exits 125 the same way. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M12.** athanor copies each output with `docker cp` from the container's work folder, by the container's ID and with the run's pinned Docker context, after it reads the exit and before it removes the container. Files land byte for byte, a relative `--output` is taken from the run's folder and no message shows its full path, and after a failing test the files land and the exit code stays the test's own. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M13.** A tar stream that breaks a name rule, the tar format, or the size or entry cap, counted across all outputs, ends the run with outcome `error`, exit 125, and `testExitCode` holding the test's exit. Everything the copy made is removed, and the repo is unchanged. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M14.** Links, devices and FIFOs are skipped and counted in `outputs.skipped`; every regular file, `desktop.ini` included, is copied. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M15.** The copy runs only after a test that passed, failed or hit the memory limit, never after a timeout, an interrupt or an error. An interrupt during the copy ends the run `interrupted` with the folder and the container removed, a copy past its own 10-minute bound, counted from its start, ends `error`, and a failed `docker cp` is quoted without the ssh login in its text. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**V3.** When the copy fails after a memory run, the result keeps `testExitCode` 137 and `containerExitCode` the container's own exit, and the message says whether the test exited on its own after a process was killed. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**V4.** After a memory run in which the test exited 0, the outputs are still copied and the outcome stays `memory`. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

**M16.** On a real engine, outputs come out of the container: files in nested folders land, a link is skipped, a missing output is named in `outputs.missing`, and no container is left. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**M17.** The boot script's `athanor-work` line never reaches the caller, with or without `--output`, and a line like it after the boot marker is test output. A run that copies needs exactly one work line holding an absolute path with no control or format character; otherwise it ends with exit 125 and copies nothing. Test: [`copy-out.test.ts`](../../../test/fast/copy-out.test.ts).

## The command line and the result

**C15.** With `--json`, stdout holds exactly one JSON object and everything else goes to stderr, the test's own stdout included; `run`, `status` and `prune` each write their own object. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**NX1.** Every refusal with exit 125, from the argument parser or from the core, prints `athanor: <what happened>` and then `NEXT: <what to do instead>` on stderr, and with `--json` the error result carries the same text as `message` and `next`. Test: [`cli.test.ts`](../../../test/fast/cli.test.ts).

**C20.** `athanor --version` prints the package's version and exits 0. Test: [`cli.test.ts`](../../../test/fast/cli.test.ts).

**G8.** When `git` or `docker` is not on PATH, the run ends with the message `<program> was not found on PATH.` and a `NEXT:` line to install it or add its folder to PATH. Test: [`proc.test.ts`](../../../test/fast/proc.test.ts).

**I22.** Output athanor captures from a program keeps a multibyte character that arrived split across two chunks. Test: [`proc.test.ts`](../../../test/fast/proc.test.ts).
