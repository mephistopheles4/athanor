# Snapshot claims

Each claim names the tests titled by its id, or how it is checked without one.

## The image and its tag

**C2.** A second run with unchanged build files makes no build: it reuses the tag, and its result says `built: false`. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C3.** A clone and a worktree of one repo, with the same Dockerfile and inputs, get the same tag, `athanor:` and 32 hex digits; a change to one input's bytes gives another. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**C28.** Only the hashed set reaches the build, the tracked files under `context` and each `inputs` file at its repo-relative path, never an ignored or untracked file, even with `--untracked`, and a repo's `tar.umask` changes neither the tag nor the modes. An input git doesn't track, an input that is a folder, an input whose place a context file takes, and a Dockerfile outside the context each exit 125 before any build, while an input keeps its executable bit, an input name is literal, and a file marked `export-ignore` still reaches the build. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**MC8.** On Windows and macOS, a `context` spelled in another case than the folder on disk names the same folder, and the run passes. It runs on Windows and macOS only. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

## What the snapshot holds

**C4.** An uncommitted edit to a tracked file, staged or not, reaches the container, and `export-ignore` and `export-subst` change nothing in what reaches it. The stash list, the index, `git status` and the refs are the same after the run. Tests: [`run.test.ts`](../../../test/fast/run.test.ts), [`docker.test.ts`](../../../test/docker/docker.test.ts).

**C5.** An untracked file git doesn't ignore is left out by default and counted in `untrackedLeftOut`, and `--untracked` includes it; an ignored file is left out either way, and the index is unchanged in both. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**M8.** A file added with `git add -N` is in the snapshot at its working-tree content, alone, beside a modified file or with `--untracked`, and in the build context when it is under `context`; the repo's index, status, refs and stash list are unchanged. Test: [`git.test.ts`](../../../test/fast/git.test.ts).

**M9.** A file added with `git add -N` and since deleted is in neither the snapshot nor the build context, and the run passes. Test: [`git.test.ts`](../../../test/fast/git.test.ts).

**Q1.** An edit of the same size made in the same second as the index's last write is in the snapshot: the index copy keeps the real index's time. Test: [`git.test.ts`](../../../test/fast/git.test.ts).

## The repo after a run

**C21.** A run, with or without `--untracked`, leaves the repo's working tree, index (its bytes and time), refs, stash list and the files of its git folder as they were, and leaves no temporary index or object folder in the state folder. A host clean filter, such as Git LFS's, can still write in the git folder (ADR 0042). Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**C30.** A run adds no object to the repo's object store in either snapshot mode: `git count-objects -v` reports the same counts after it. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

## The archive step

**T11.** Both tar streams keep their pinned line endings, global attributes file and file modes against a global git config that sets others: LF stays LF, the snapshot's files have mode 664 and the build context's 644. Test: [`git.test.ts`](../../../test/fast/git.test.ts).

**C32.** In a repo with `core.autocrlf=true`, a file stored with LF arrives with LF in the snapshot and in the build context. Test: [`run.test.ts`](../../../test/fast/run.test.ts).

**G2.** A `GIT_COMMON_DIR` or `GIT_WORK_TREE` in the environment never reaches the archive folder: the repo's config is not written, both streams carry the committed bytes, and no filter the other repository defines runs. Test: [`archive.test.ts`](../../../test/fast/archive.test.ts).

**G5.** A required filter whose smudge always fails, the shape of Git LFS with no store, does not fail the run, and its file arrives in both streams as committed. Test: [`archive.test.ts`](../../../test/fast/archive.test.ts).

**G6.** The tree's own `ident` and `working-tree-encoding` attributes still apply in the snapshot, as a checkout would apply them. Test: [`archive.test.ts`](../../../test/fast/archive.test.ts).

## Naming a base

**B1.** A base name that is empty, starts with `-`, holds a space or revision syntax exits 125 before any Docker call, naming `--base` or the file and key. A name must then resolve to one branch, remote-tracking branch or tag, given directly: a pseudo ref such as `HEAD`, a commit id, `refs/stash`, a missing or ambiguous name, a name that goes through a symbolic ref, `refs/heads/athanor` and anything under it, and a command's `base` naming a local branch each exit 125 before a slot is taken, with advice that works; a name with a control or format character is taken and shown escaped. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B2.** `--base` overrides a command's `base`, works with a named command that has none and with a whole command after `--`, and a command's `base` reaches only that command. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B8.** A run with a base prints `base <name> at <tip>, merge base <merge base>.` and its result carries `base` with `ref`, `tip` and `mergeBase` as full names and ids, under `schema` 1. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

## What a base carries

**B3.** Put into a fresh repo, the carried files give the host's merge bases, the files at the merge base and at the base's tip, the snapshot's tree as the index and `refs/heads/athanor` at the host's HEAD, for a diverged branch, a merged side line, a sha256 repo, either side an ancestor of the other, two merge bases, a linked worktree, and uncommitted and untracked files. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B4.** With a base the stream carries exactly four more files under `.athanor-base/`, holding only the commit, tree and file objects of the carried commits and no remote, hook, setting, stash, reflog or note; a repo that limits its pack size still carries one pack. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B5.** An inherited git setting, such as a promisor remote in `GIT_CONFIG_PARAMETERS`, does not change what a run with a base does. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B6.** Without a base the stream, the boot script and the result are as before bases existed, and a tracked `.athanor-base` rides as any file; with a base the boot script is the fixed one for the repo's object format. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B7.** A tracked `.athanor-base`, an untracked one with `--untracked`, unrelated histories, a shallow clone and a partial clone each exit 125 before a slot is taken and before any container, with no object fetched or written. A failure while building the pack exits 125 with a message that names no path, frees the slot and leaves no scratch folder. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

**B9.** A run with a base leaves the repo's stash, index, status, refs and objects as they were and no scratch folder behind, and removes the four carried files as soon as the stream is written, while the container still runs. Test: [`base.test.ts`](../../../test/fast/base.test.ts).

## A base inside the container

**B10.** In a real container, a base gives the host's merge base, the snapshot on the host's HEAD on the branch `athanor` (HEAD itself on a clean tree), a shallow list, a clean connectivity check, no remote, none of the host repo's settings and no carried folder left; the time limit and copy-out work as without a base. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**B11.** A check that compares the branch with its base, such as a version-bump rule, fails without a bump and passes with one, as the same check does on the host. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**B12.** An image without git ends a run with a base as an error, exit 125, saying the image needs git, 2.29 or later for a sha256 repo; a run without a base on the same image runs as before. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).

**GI1.** A run with a base boots within 3 seconds of the same run without one. Test: [`docker.test.ts`](../../../test/docker/docker.test.ts).
