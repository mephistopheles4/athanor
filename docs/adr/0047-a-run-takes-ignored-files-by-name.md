# 0047. A run takes ignored files by name

Date: 2026-12-27 · Status: accepted, on the owner's merge · Extends: 0007 · Source: ATH-43

A person may want to test a change to a file git ignores. `athanor run
--ignored <path>`, repeatable, adds that file or whole folder to the snapshot.
It takes paths, not every ignored file: a flag for all of them would send
`node_modules`, often huge and built for another OS, along with every `.env`.

- **Only the command line asks.** There is no configuration key and no
  environment variable, so a repo's `athanor.json` can't ask for a person's
  ignored files. A script or an agent can still pass the flag.
- **The person chooses.** An ignored file often holds a secret, and the test
  code can read it and send it out (ADR 0046). The help and the README say so.
  athanor doesn't prompt, scan for secrets or refuse a name.
- **The flag adds nothing to the build** (ADR 0006), so no image or build cache
  keeps a file because of it. A path on the configuration side can still take
  the same file (ADR 0039).
- **A named path goes whole or the run is refused.** git leaves out, with no
  error, what is in `.git`, in another repository or in a submodule, so athanor
  reads back what each path gave. A symbolic link goes as a link.
- **A Windows junction is followed**, as with `--untracked`, so a folder that
  holds one can send files from outside the repo. Finding them would mean
  walking every named folder. A repo can plant one, through an npm `file:`
  dependency say, but a repo you don't trust is out of scope (ADR 0033).
