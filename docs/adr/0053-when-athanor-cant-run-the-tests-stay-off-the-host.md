# 0053. When athanor can't run, the tests stay off the host

Date: 2027-01-01 · Status: accepted, on the owner's merge · Supersedes in part: 0024 (the host run with a named reason) and 0043 (exit 125 allows one) · Source: ATH-56, asked for by the session that leads the-pact's PACT-524, as its own pick

The pact's athanor hook refuses a test run on the machine while Docker answers,
whatever reason it gives. This repo's guide and its own hook still told an agent
session to take that run when athanor could not.

**Decision.** The guide and the hook's refusal offer no host run. A session does
this instead:

- **Docker is down:** start it. If it won't start, push and leave the run to CI.
- **Exit 124 or 137:** run a smaller part, or raise the limit in `athanor.json`.
- **Exit 125:** do what the message says. If that doesn't help, leave the run to
  CI.

**What stays.** The runner takes `--host-fallback=<reason>` as before, for a
machine without the pact, and this repo's hook lets it through. The docker tier
runs on the host.

**What it costs.** With Docker down for good, a session has no test result until
CI gives one.

**Rollback.** Revert the change; ADR 0024 is whole again.
