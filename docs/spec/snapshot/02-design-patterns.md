# Snapshot design patterns

<!-- toc -->

- [A scratch folder per run](#a-scratch-folder-per-run)
- [Recording the work on a copy of the index](#recording-the-work-on-a-copy-of-the-index)
- [Every set of files is a git tree](#every-set-of-files-is-a-git-tree)
- [One archive step, in a folder of athanor's own](#one-archive-step-in-a-folder-of-athanors-own)
- [Three git environments](#three-git-environments)
- [Refuse before the slot, carry after it](#refuse-before-the-slot-carry-after-it)
- [A base rides after the tree](#a-base-rides-after-the-tree)
- [Paths are literal, and git runs with no shell](#paths-are-literal-and-git-runs-with-no-shell)
- [Refusals name a next step and no path](#refusals-name-a-next-step-and-no-path)

<!-- /toc -->

## A scratch folder per run

Each run makes its own folder under `runs/` in the state folder. It holds an
object folder whose `info/alternates` names the repo's own object store, the
copies of the index, an empty file, the archive folder and, with a base, the
pack. Every git call that records the work sets `GIT_INDEX_FILE` to a copy and
`GIT_OBJECT_DIRECTORY` to that folder, so new objects land there and the repo's
own store and index stay as they were. athanor writes the alternates file
rather than setting `GIT_ALTERNATE_OBJECT_DIRECTORIES`, whose separator differs
by platform. The run removes the folder when it ends, and each `run` or `serve`
start and each `prune` remove any older than 24 hours, left by a hard kill.
[ADR 0007](../../adr/0007-snapshots-never-write-the-repo.md)

## Recording the work on a copy of the index

By default the snapshot is a `git stash create` commit made on a copy of the
real index, after `git add -u` turns each `git add -N` entry into a real one.
On a clean tree it is HEAD itself. With `--untracked` it is a tree written from
a fresh index filled from HEAD and then `git add -A`. The copy keeps the real
index's file times, because git trusts a cached stat only for a file older
than the index. The untracked, non-ignored files are counted either way, and a
run without `--untracked` names how many it left out.
[ADR 0007](../../adr/0007-snapshots-never-write-the-repo.md)

## Every set of files is a git tree

The snapshot and the build context are both git objects, never a folder copy.
The build context is the tree of the tracked files under `context`, at their
working-tree state, with each `inputs` file added at its repo-relative path. It
is wrapped in a commit with no parent and a fixed author, date and message. The
tag is `athanor:` and the first 32 hex digits of a SHA-256 over the format
version `athanor-image-v2` and the tree id, so it changes when a file the build
sees changes and stays the same across clones, worktrees and git versions. An
outside configuration's files join the same tree, so the same formula covers
them.
[ADR 0006](../../adr/0006-the-image-is-built-from-the-hashed-set.md) ·
[ADR 0010](../../adr/0010-inputs-keep-their-repo-relative-path.md) ·
[ADR 0039](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## One archive step, in a folder of athanor's own

Both tar streams come from `git archive` with `GIT_DIR` set to a bare git
folder athanor makes in the scratch folder, of the repo's object format. Its
`info/attributes` is `* -export-ignore -export-subst -filter`, so the stream
holds the whole tree and no filter driver runs. Every archive pins
`core.autocrlf=false`, `core.eol=lf` and `core.attributesFile` to the empty
file. The snapshot's pins `tar.umask=0002`, git's default, and the build
context's pins `0022`. The tree's own `text`, `eol`, `ident` and
`working-tree-encoding` attributes still apply. The folder's `git init` and
every archive drop `GIT_COMMON_DIR` and `GIT_WORK_TREE`, so neither can place
another repository there; the host's other git settings apply. A change here is
security-sensitive work.
[ADR 0020](../../adr/0020-the-archive-step-carries-the-tree-as-committed.md) ·
[ADR 0038](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Three git environments

The calls that record the work run with the host's git configuration and
`GIT_*` variables, clean filters included, apart from the index, the object
folder and literal pathspecs, which athanor sets. The archive step takes the
host's environment minus the two repository-location variables. The calls that
resolve and carry a base run in a clean environment: no inherited `GIT_*`
variable, an empty global config, no system config or attributes, lazy
fetching off, and the run's object folder. The repo's own config is still read
there, its replace refs and grafts included.
[ADR 0042](../../adr/0042-a-snapshots-git-calls-take-the-hosts-git-settings.md) ·
[ADR 0032](../../adr/0032-a-named-base-rides-in-the-snapshot.md) ·
[ADR 0038](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Refuse before the slot, carry after it

The run settles the image before it waits, so a cold build never holds a slot,
and settles it again once the slot is held, in case a prune removed the tag
meanwhile. It takes the snapshot and resolves the base before the wait too, so
a base that can't be carried ends the run with 125 before a slot is taken and
before any container. The base's pack is built only once the slot is held, so
its copy of the history sits in the state folder for as short a time as the
run allows.
[ADR 0032](../../adr/0032-a-named-base-rides-in-the-snapshot.md)

## A base rides after the tree

A carried base is four files, `pack`, `shallow`, `refs` and `tree`, added to
the snapshot's own tar under `.athanor-base/` with `git archive --add-file`. The
pack holds every commit from the merge bases onward on both sides, listed
commit by commit, with each tree and file it reaches and the snapshot's tree.
The run removes the four files as soon as the archive ends. Inside, one of two
fixed boot scripts, picked by the repo's object format, rebuilds the repository;
the boot scripts belong to [run](../run/03-modules.md). Without a base, the
stream, the boot script and the result are the same as before bases existed.
[ADR 0032](../../adr/0032-a-named-base-rides-in-the-snapshot.md)

## Paths are literal, and git runs with no shell

Every git call is an argument array with `shell: false`, and every recording
call sets `GIT_LITERAL_PATHSPECS=1`, so an `inputs` name such as
`secret[1].env` names that file and never a pattern. A base name passes a
syntax check before git sees it and reaches git after `--end-of-options`.
[ADR 0002](../../adr/0002-no-shell.md) ·
[ADR 0032](../../adr/0032-a-named-base-rides-in-the-snapshot.md)

## Refusals name a next step and no path

Every refusal is an `AthanorError` with a message and a next step, and the run
exits 125. A git failure shows git's first line. A failure to write the base's
pack, or to read a file in the configuration folder, names the error's code
and never the path, which holds the account name.
[AGENTS.md](../../../AGENTS.md#rules-for-changes)
