# 0048. The snapshot is written from the index

Date: 2026-12-27 · Status: accepted, on the owner's merge · Amends: 0007, 0042 · Source: ATH-47

A run sends the files git tracks, and git's index says which those are. The
snapshot is written from a copy of the index: `git add -u` brings each tracked
file to its working-tree content, or with `--untracked` `git add -A` adds the
untracked files too, and `git write-tree` writes the tree. The image
build reads its tracked files the same way (ADR 0006).

- **A file taken out of the index** and still on disk is untracked, or ignored
  when git ignores it, whether or not the removal is committed.
- **An ignored file added with `git add -f`** is tracked, so it is sent.
- **A file marked `skip-worktree` or `assume-unchanged`** goes as the index
  holds it, since git doesn't read it from disk.
- **The snapshot's id** in the result is the tree's, or HEAD's commit when HEAD
  holds the same tree.
- **With a base**, the commits from the merge base onward go, with every file
  they hold (ADR 0032).
