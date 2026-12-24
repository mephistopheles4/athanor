# 0045. Merging the release pull request is the release

Date: 2026-12-24 · Status: accepted, on the owner's merge · Amends: 0031, 0035 · Supersedes: 0029 · Source: the owner's decision on ATH-41

The owner's merge of release-please's pull request makes the tag and the GitHub
release, as in grimoire and the-pact, so the three repos release one way. Before
this, the owner pushed the tag, and made the GitHub release by hand once the
version was live on npm.

## Decision

- release-please makes the `vX.Y.Z` tag and the GitHub release at the merge, and
  moves the pull request's label. No person reads the release as a draft (0031);
  the owner reads its notes in the pull request.
- Its workflow then starts `release.yml` on the tag, from a second job that holds
  `actions: write` alone. GitHub starts no push run for a tag that a workflow's
  own token made, and lets that token start a workflow by `workflow_dispatch`.
- `release.yml` starts on a push of tags `v*` or a `workflow_dispatch` with no
  inputs (0035 had the first alone). It runs for the owner, or for
  `github-actions[bot]` by `workflow_dispatch` on a `vX.Y.Z` tag, and it waits for
  `ci` on the commit, which the same merge started.
- The ruleset "Only admins create tags" goes, because it refuses release-please's
  tag. "Tags never move" and immutable releases stay (0031).
- The approval of the `npm` environment, stage-only publishing and npm's
  two-factor approval stay (0019). A release candidate still starts with the
  owner's tag, and gets no GitHub release (0035).

## What this gives up

- **The Zenodo record comes before npm.** A version that fails `check`, or that
  the owner never approves on npm, keeps its tag, its GitHub release and its
  permanent record, and the next release takes a new version.
- **Anyone who can write to the repo can make a `v*` tag,** and so a GitHub
  release and a Zenodo record on any commit. Such a tag also starts the
  `release.yml` at its own commit. If that file asks for the `npm` environment,
  the owner's look before that approval holds. An edited one can leave it out and
  still get an identity token and a signature: npm's binding to the environment
  and the approval on npm hold there.
- **The owner's approval of the release pull request now releases.** It stays
  through later pushes, so the owner approves and merges the head they read in
  one go.
- **A merged release pull request can release again,** if someone who can edit
  pull requests and labels sets its label back. It makes a tag, a GitHub release
  and a Zenodo record, and `check` refuses to stage it.

A key or app that gets past the ruleset would have kept it, and was turned down:
it is a stored credential that can leak, and the other two repos have none.

## Revisit

- If a tag or a release appears that follows no release pull request.
- If GitHub lets a ruleset name a workflow's token on its bypass list.
