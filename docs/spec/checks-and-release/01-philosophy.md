# Checks and release philosophy

This part is how athanor itself is built, checked, tested and released. It
serves the people who change athanor, agent sessions included, and the users
who install `@mephistopheles4/athanor` from npm. Its purpose is that every
change is built and checked the same way on the owner's machine, in an agent
session and in CI, and that a version reaches npm only after the owner has
looked at it.

The driver is trust at low cost. athanor runs on its users' machines and
starts their tests, so it keeps few packages on its supply chain, runs no
shell, and leaves no path to a live version that skips the owner.

- **Node's own modules only.** `package.json` has no `dependencies`. The dev
  packages are the compiler and Node's types, pinned exactly in the lockfile.
  [No runtime dependencies](../../adr/0001-no-runtime-dependencies.md)
- **No shell.** Every child process starts from an argument array with
  `shell: false`, and the source check fails the build on any other form.
  [No shell](../../adr/0002-no-shell.md)
- **TypeScript compiled to `dist/`, with install scripts off.** Every test
  tier and every pack builds first, and no package's install script runs in
  the repo. [Install scripts off](../../adr/0018-typescript-compiled-to-dist-with-install-scripts-off.md)
- **An agent's fast runs go through athanor.** A hook refuses an agent
  session's host run of the fast tier while athanor is installed, and the
  session names a fallback when athanor can't run. The hook is a nudge that
  fails open. [Agent hook](../../adr/0024-a-hook-holds-agent-fast-runs-to-athanor.md)
- **Two Node lines.** The floor, the oldest line athanor supports, is 24 and
  runs on Linux, macOS and Windows. The newest LTS line, 26, runs on Linux
  alone, to spend less runner time across the owner's repos.
  [Two Node lines](../../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)
- **The workflow only stages.** The owner's tag starts the release
  workflow, which stages one tarball on npm through the trusted publisher.
  The version goes live only on the owner's npm two-factor approval, after
  comparing it with a local pack.
  [Staged releases](../../adr/0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md) ·
  [A tag starts staging](../../adr/0035-a-tag-starts-staging.md)
- **Tags are fixed, and the GitHub release is made by hand.** Zenodo keeps a
  release for good, so the owner makes it after the version is live and reads
  it as a draft first.
  [Release by hand](../../adr/0029-a-github-release-is-made-by-hand-after-the-version-is-live.md) ·
  [Fixed tags](../../adr/0031-every-tag-is-fixed-and-a-release-is-read-as-a-draft.md)

The checks in the repo's own files, the workflow rules and the release guards
among them, catch honest mistakes. A tag run uses the workflow file at its
commit, so the controls that hold sit outside the repo: the rulesets, the
`npm` environment, npm's binding to the workflow, and the owner's look and
two-factor approval. No check sees a hijacked compiler, which every build
uses; that is the accepted class "The release and CI supply chain".
[Release and CI](../../threat-model.md#release-and-ci)

The workflow rules and the Node lines test read YAML as lines, with no YAML
package. They see only block style, and a layout they cannot read fails
them. Adding a dev package to read YAML would widen the supply chain this
part keeps narrow.
