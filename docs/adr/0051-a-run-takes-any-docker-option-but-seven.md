# 0051. A run takes any Docker option but seven

Date: 2026-12-27 · Status: accepted, superseded in part by 0052 · Supersedes in part: 0016 (the fixed option list) and 0046 ("no switch") · Extends: 0009, 0023, 0033 · Source: ATH-45, the owner's words of 2026-10-23 and 2026-12-27, the second relayed by the lead session

The test container keeps test runs under control: limits, a queue and a clean
copy of the work, so that runs don't crash the machine or each other. It is not
a protection from what the tests do. The same tests run without athanor have
the whole computer.

ADR 0016 fixed the container's `docker run` options, and each need since then
took a setting of its own. A test that wants a GPU, a cache folder or more
shared memory could not use athanor.

**Decision.** `dockerOptions`, a list of raw `docker run` options, is a key of
the repo configuration, of an outside configuration in its place, and of the
machine configuration. `athanor run --docker-option <option>`, repeatable,
gives one on the command line.

- **The order** is athanor's defaults, the repo's, the machine's, then the
  command line's. Docker keeps the last value of a single-value option and adds
  up the ones that repeat, such as `--volume`.
- **Three defaults step aside**, because Docker alone would not let the later
  value win (tried on Docker 29.10.2). Docker refuses two kinds of network
  together, so athanor passes only the networks of the last place that names
  one. It refuses a memory above the swap value, so the swap follows
  `--memory`. It adds back a capability that is both dropped and added, so
  athanor does not add one the user drops.
- **One option in each entry, in long form**, with `=` before any value. A
  loose word would be read by Docker as the image. athanor keeps no copy of
  Docker's own option list.
- **Seven options are refused**, exit 125, each because it breaks a run or its
  result: `--name`, `--detach`, `--interactive`, `--tty`, `--rm`, `--restart`
  and `--pid`. With `--restart`, a test that exited 3 read back as exit 0, a
  false pass. With `--pid=host`, the time limit in the container would end
  processes outside it. `src/container-settings.ts` holds the reason for each.
- **athanor's labels and `ATHANOR_GRACE_LIMIT` come after the user's options**,
  so they hold without a refusal.
- **No line on a run says which options it uses.** When a test never starts,
  the message names them, without their values, as a possible cause.
- **`athanor serve` and the image build take none.** They depend on other
  options, and nobody has asked.

**What it costs.** A repo can mount a folder of the machine or start a
privileged container, as its tests can already do anything when run on the
host. A repo's `--memory`, `--cpus` and `--pids-limit` are not held to the
machine's ceilings, as its own keys are; a machine that wants another value sets
the option in its own `dockerOptions`, which come later. An option given without
the value it needs takes the next one as its value, and Docker usually refuses
the run. A published port can be open to the local network, and two runs that
ask for the same one collide. Option values sit in the engine's record of the
container. A folder mounted over the work folder gets the snapshot
unpacked and committed in it. athanor 0.5.0 and older refuse the new key.

**The public interface** gains a key and a flag, so neither `schema` nor the
major version moves.

**Alternatives.** Refusing the key in a repo's configuration, and a line on
each run naming the options in use, were in the first spec. Both treated the
container as a protection, and the owner's words of 2026-12-27 dropped them.

**Rollback.** Revert the change; ADR 0016 and ADR 0046 are whole again.
