# Machine philosophy

The machine part is what athanor keeps and checks once per machine, across
every repo and worktree that runs it: the run slots and their locks, the run
limit, the queue, the run files, `athanor status`, `athanor prune`, the state
folder, and the checks on which Docker engine a run may use. It serves a
person, or a lead session, with several agent sessions testing at once on one
computer. They need the runs to share the machine without colliding, to take
turns in a fair order, and to say who is doing what.

The driver is parallel sessions on one machine with no service to install: each
`athanor run` is a short process that finds its place by itself, and a run
that dies never blocks the others for long.

- **The OS holds the slot.** A run holds slot n by listening on a named pipe
  on Windows, an abstract socket on Linux, or a port on 127.0.0.1 on macOS.
  The OS frees it when the process ends, even after a hard kill, so there is
  no lock file to clean up. [Slot lock decision](../../adr/0004-the-os-lock.md) ·
  [macOS lock decision](../../adr/0037-the-macos-lock-is-a-loopback-port.md)
- **One limit for the machine.** At most N runs go at once: `ATHANOR_MAX_RUNS`,
  else `maxRuns` in the machine configuration, else 2. Every caller should use
  the same N; a run warns when it sees another.
  [Machine configuration decision](../../adr/0009-machine-configuration-and-ceilings.md)
- **First come, first served.** Waiting runs take slots in the order they
  arrived. A waiter that stops writing its run file is passed over within 15
  seconds. A run can give up waiting and exit 75 with outcome `busy`, which
  never reads as a test's timeout or as a Docker fault.
  [Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)
- **Details stay where their reach allows.** The lock's answer, which can
  cross the network on Windows and reach containers on macOS, holds a random
  run id and no more than before. Container labels hold no path, branch or
  argument. The run file in the state folder holds the rest.
  [Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)
- **Show, don't stop.** `athanor status` flags a run whose caller has ended
  and a container left on a free slot, each with a `NEXT:` line. athanor stops
  and removes nothing on the user's behalf; the next run on a slot clears that
  slot's own leftover.
  [Run file decision](../../adr/0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md)
- **Docker on this machine, unless the machine says otherwise.** `athanor run`
  refuses an engine or builder off this machine, and plain tcp, unless the
  machine configuration sets `allowRemoteDocker` or `allowPlainTcp`. A repo
  cannot set either. What was checked is pinned for the run.
  [Remote engine decision](../../adr/0021-docker-off-this-machine-refused-by-default.md) ·
  [Plain tcp decision](../../adr/0013-plain-tcp-refused-by-default.md)
- **The state folder is the owner's.** It is `.athanor` in the home folder,
  or `ATHANOR_HOME`. athanor sets no mode on it; the umask decides who can
  read it, and the README says how to make it private.
  [State folder decision](../../adr/0011-the-state-folder.md) ·
  [Cut guards](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

The machine itself is out of scope in the
[threat model](../../threat-model.md#scope): another local program can take a
slot's name, fake what `status` shows, or read a run file, and athanor does
not defend against it. Runs in different state folders, and an older athanor
that writes no run file, take part in no queue order, so the README asks to
update every caller on a machine together. `status` and `prune` send no repo
data, so they use Docker as configured and skip the engine checks.
