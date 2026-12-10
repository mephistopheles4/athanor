# Snapshot philosophy

The snapshot part decides what a run sends out of the repo. It takes the work
as git sees it, the tracked files with their uncommitted edits, and hands it to
the test container as one tar stream. It makes the build context from the
tracked files under `context` and the listed `inputs`, names the test image by
a hash of that set, and builds the image only when Docker lacks that tag. With
a base, it carries the base's history in the same stream. It does not start the
container, read the result or read the configuration: [run](../run/01-philosophy.md)
and [configuration](../configuration/01-philosophy.md) do.

It serves the sessions and agents that test their work on one machine, each in
its own worktree, often with nothing committed yet. The driver is a test of the
current work without a commit, from an image that every clone and worktree of
the repo shares, with the repo left as it was.

- **The repo is never written.** Every git call works on a copy of the index
  and writes its objects to a per-run folder in the state folder. After a run
  the repo's index, refs, stash list, working tree and object store are as they
  were. A host clean filter, such as Git LFS's, can still write in the repo's
  git folder.
  [ADR 0007](../../adr/0007-snapshots-never-write-the-repo.md) ·
  [ADR 0042](../../adr/0042-a-snapshots-git-calls-take-the-hosts-git-settings.md)
- **The build gets exactly the hashed set.** The build context is a git tree of
  the tracked files under `context` plus each `inputs` file, and the image tag
  is a hash of that tree. Untracked, ignored and git files never reach the
  build, and the same files give the same tag in every clone. The tag is a
  cache key, not a control.
  [ADR 0006](../../adr/0006-the-image-is-built-from-the-hashed-set.md) ·
  [ADR 0010](../../adr/0010-inputs-keep-their-repo-relative-path.md)
- **The archive carries the tree as committed.** Both streams come from
  `git archive` in a git folder of athanor's own, with no content filter and
  with line endings, the global attributes file and file modes pinned. A Git
  LFS file arrives as its pointer.
  [ADR 0020](../../adr/0020-the-archive-step-carries-the-tree-as-committed.md) ·
  [ADR 0038](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)
- **Host git settings are the machine's.** The calls that record the work take
  the host's git configuration and `GIT_*` variables, and so does the archive
  step, apart from what it pins. athanor guards against no attacker on the
  owner's own machine.
  [ADR 0042](../../adr/0042-a-snapshots-git-calls-take-the-hosts-git-settings.md) ·
  [ADR 0033](../../adr/0033-athanor-isolates-parallel-runs-not-a-hostile-repo.md)
- **A base rides in the snapshot.** A run that names a base carries every
  commit from the merge base onward, with the files they hold, and nothing of
  the repo's settings, hooks or remotes. athanor never fetches, and a base that
  can't be carried is refused before a slot is taken.
  [ADR 0032](../../adr/0032-a-named-base-rides-in-the-snapshot.md)

The trade-offs the owner accepted: the snapshot carries uncommitted work, and
with `--untracked` every untracked file git doesn't ignore, so a secret there
reaches the container. With a base, deleted files and other people's names and
emails go too. Where the engine is shared or remote, its operator sees all of
it. The README's [Secrets](../../../README.md#secrets) and
[What athanor doesn't protect you from](../../../README.md#what-athanor-doesnt-protect-you-from)
say what to keep out, and the threat model's
[engine boundary](../../threat-model.md#the-docker-engine-and-builder) holds the
record.
