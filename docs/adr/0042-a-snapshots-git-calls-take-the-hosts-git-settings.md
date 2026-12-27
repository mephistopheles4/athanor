# 0042. A snapshot's git calls take the host's git settings

Date: 2026-12-05 · Status: accepted, on the owner's merge · Amends: 0007 · Amended by: 0048 · Source: ATH-2 (issue 42), a session's pick under ADR 0033 and ADR 0038

The git calls that record uncommitted work run against the real repo, with
athanor's own index (a copy of the real one, or a fresh one) and its per-run
object folder (ADR 0007): `git stash create`, `git add -A` (with
`--untracked`), `git add -u`, and `git hash-object -w --path=` for the build's
`inputs` (ADR 0010). Each reads the repo's attributes,
the host's git configuration and the host's `GIT_*` variables. A clean filter
that the repo's attributes name runs on the host, and Git LFS's clean filter
writes files under the repo's `.git/lfs` folder.

Issue 42 asked whether athanor should stop that, and named three ways: turn
each filter driver off on the command line, refuse a run whose attributes name
a filter, or leave the filters running and record it. athanor leaves them
running.

- **Why.** The attributes are the repo's own, and ADR 0033 trusts a repo's own
  code. The git configuration and the environment are the machine's, which
  ADR 0033 and ADR 0036 put out of scope, and ADR 0038 cuts guards that
  protect only against that machine. Turning the filters off, or refusing,
  would guard against no attacker in scope. It would also change what the
  snapshot holds: a Git LFS file's blob is its pointer today, as in the
  committed tree the archive step carries.
- **What ADR 0007 keeps.** After a run, the repo's index, refs, stash list,
  working tree and object store are the same as before it. Other files in the
  repo's git folder are not covered: a clean filter can write there, as Git
  LFS does in `.git/lfs`, and those files stay.
- **The inherited variables.** The recording calls keep the host's `GIT_*`
  variables, apart from `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY` and
  `GIT_LITERAL_PATHSPECS`, which athanor sets. A variable such as `GIT_DIR` or
  `GIT_WORK_TREE` can point them at another repo or tree; the environment is
  the machine's. The archive step still drops `GIT_COMMON_DIR` and
  `GIT_WORK_TREE` (ADR 0038), and a named base's git calls still run
  with no inherited `GIT_*` variable (ADR 0032).

No control, flag, configuration key, exit code, JSON field or message changes.
A guard here, if the owner wants one later, is its own spec with the security
pair, and a new record.
