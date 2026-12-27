# 0046. A test run has the network

Date: 2026-12-24 · Status: accepted, on the owner's merge, superseded in part by 0051 ("no switch") · Supersedes in part: 0016 (`--network none` and the proxy names) and 0038 (its K2) · Extends: 0033 · Source: ATH-1, the owner's decision of 2026-12-24

athanor is a queue for test runs: it holds them in order and caps how many go
at once. The owner never asked it to keep tests off the network. ADR 0005 set
`--network none`, ADR 0015 and ADR 0016 carried it on, and ADR 0038 kept it as
K2. A test that needs a live service could not use athanor.

**Decision.** `athanor run` starts the test container with `--network bridge`,
Docker's default network, as `athanor serve` does (ADR 0034). There is no
switch: no repo key, no machine setting, no notice and no named network.

- **The proxy names are no longer set empty on a run.** ADR 0016 blanked them
  to keep a proxy password from the test code, and with no network the test
  lost nothing by it. With the network, a test behind a proxy needs them, so the Docker client's own proxy settings
  reach the test, as they reach the image build. `serve` still sets them empty.
- **What stays.** The queue and its slots, the memory, time and process limits,
  a fresh container per run, no host folder in it, and the rest of ADR 0016: the
  six capabilities, `no-new-privileges`, no `-v`, `--mount` or `--privileged`,
  and no `-e` but `ATHANOR_GRACE_LIMIT`.
- **Ports.** Each container has its own, and a run publishes none, so two runs
  at once can listen on the same port.
- **The public interface is unchanged.** No flag, key, exit code or JSON field
  changes, so neither `schema` nor the major version moves.

**What it costs.** A test that forgets to fake a service can reach the real
one, as it can on the host. A hijacked package can send the snapshot out during
a test. In the image build it can already send out the files the build gets
(the tracked files under `context`, and `inputs`); the rest of the snapshot,
with `--untracked` files and a base's history, is newly exposed. A test can also reach this
machine, its local network and other containers on the default bridge, and a
proxy password in the Docker client's configuration reaches the test and the
engine's record of its container. The threat model puts a repo's own code out of
scope (ADR 0033).

**Alternatives.** A repo switch with a machine veto and a notice was designed in
October 2026 and dropped: it kept a limit the owner had not asked for.

**Rollback.** Revert the change; ADR 0016 is whole again.
