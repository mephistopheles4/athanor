# Checks and release modules

[AGENTS.md](../../../AGENTS.md) holds the rules for changes and how to run the
tests, [the release steps](../../releasing.md) hold the owner's steps, and
[the threat model](../../threat-model.md#release-and-ci) holds the release and
CI boundary in detail. The files define what runs.

## Ownership

| Module | Files | Owns and leaves to others |
| --- | --- | --- |
| Build | [`scripts/build.mjs`](../../../scripts/build.mjs), [`tsconfig.json`](../../../tsconfig.json), [`test/tsconfig.json`](../../../test/tsconfig.json), [`package.json`](../../../package.json) | Clears `dist/` and compiles `src/` with the repo's own compiler. Sets the floor in `engines`, the exact dev-package pins, the shipped `files` and the `#dist/*` import the tests use. Leaves what `src/` does to the other parts. |
| Install settings | [`.npmrc`](../../../.npmrc), [`package-lock.json`](../../../package-lock.json) | Turns install scripts off for every npm command in the repo, and pins each dev package by hash. Holds no credential. |
| Source check | [`scripts/check-source.mjs`](../../../scripts/check-source.mjs) | Fails on a shell use in `bin/`, `src/`, `scripts/` and `.claude/hooks/`. Reads no test file and no `dist/`. |
| Test runner | [`test/run.mjs`](../../../test/run.mjs) | Builds, runs a tier's test files side by side, prints the result line, and takes and checks `--host-fallback=<reason>`. Leaves the tests, their helpers and the fake Docker to the parts they test. |
| Agent hook | [`.claude/settings.json`](../../../.claude/settings.json), [`.claude/hooks/athanor-guard.mjs`](../../../.claude/hooks/athanor-guard.mjs) | Reads each Bash and PowerShell call of an agent session and refuses a host fast run while athanor is installed. Runs only athanor's `--version`, with no shell. Allows nothing and stops no other call. |
| Own tests in athanor | [`athanor.json`](../../../athanor.json), [`test/container/Dockerfile`](../../../test/container/Dockerfile) | Names the image and the commands `fast`, `types` and `check` that agent sessions run through athanor. Leaves how a run works to the run part. |
| Workflow rules | [`scripts/check-workflows.mjs`](../../../scripts/check-workflows.mjs) | Reads every workflow by lines and fails on a broken checkout, setup-node, cache, token, secret or release rule, naming file and line. |
| CI | [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml), [`test/fast/node-lines.test.ts`](../../../test/fast/node-lines.test.ts) | Runs the checks and both tiers on every pull request and push to `main`, on two Node lines, behind the one required check `ci`. The Node lines test holds the floor, the legs and `ci`'s shape. |
| Pack check | [`scripts/check-pack.mjs`](../../../scripts/check-pack.mjs) | Lists a tarball with `tar` and fails on any entry outside the allowed list or a missing `dist/index.d.ts`. Shared by CI and the release. |
| Release | [`.github/workflows/release.yml`](../../../.github/workflows/release.yml), [`scripts/check-release-ref.mjs`](../../../scripts/check-release-ref.mjs) | Guards the tag, the actor, the commit and CI, checks the tag against the version, tests, packs once, and stages that tarball with the dist-tag from its own version. Leaves making a version live, and the GitHub release, to the owner. |
| Updates | [`.github/dependabot.yml`](../../../.github/dependabot.yml) | Proposes action and dev-package updates after 7 days, and holds the majors of `@types/node` and `typescript`. Never moves a `node-version`. |
| Tables of contents | [`scripts/toc.mjs`](../../../scripts/toc.mjs), [`scripts/toc.config.json`](../../../scripts/toc.config.json) | Writes, or with `--check` checks, each long doc's table. Vendored from the-pact; its Source line names the commit. |
| Lock probe | [`scripts/probe-pipe.mjs`](../../../scripts/probe-pipe.mjs) | Run by `ci-macos` to check the slot lock's criteria on a Mac. The lock itself belongs to the machine part. |

## Boundaries

| Boundary | What crosses and who can use it | Threat model |
| --- | --- | --- |
| The npm registry and the dev packages | The compiler and Node's types, installed by `npm ci` from the lockfile's hashes with install scripts off, their signatures checked. The compiler then runs as the owner in every build. | [Release and CI](../../threat-model.md#release-and-ci) · [Accepted threat classes](../../threat-model.md#accepted-threat-classes) |
| Actions and the update bot | Actions pinned by full SHA and linted by zizmor; the update bot's pull requests, which wait 7 days and which the owner merges. | [Release and CI](../../threat-model.md#release-and-ci) |
| A pull request and CI | Pull-request code runs with a read-only token, no secret and no Actions cache. The ruleset requires `ci` before a merge to `main`. | [Release and CI](../../threat-model.md#release-and-ci) |
| The owner's tag and the release workflow | A pushed `v*` tag, which only an admin creates and nothing moves, starts `release.yml` at the tagged commit. Its guards catch mistakes; the rulesets and the `npm` environment hold. | [Release and CI](../../threat-model.md#release-and-ci) |
| The publish job and npm | After the owner approves the `npm` environment, `publish` mints an identity token and stages one tarball with provenance. Only the owner's two-factor approval on npm makes it live. | [Release and CI](../../threat-model.md#release-and-ci) · [Accepted threat classes](../../threat-model.md#accepted-threat-classes) |
| The owner and the GitHub release | The owner makes the release by hand, as a draft, after the version is live; Zenodo archives it for good. | [Release and CI](../../threat-model.md#release-and-ci) |
| An agent session and the host | The hook reads the session's command as data and answers with a fixed refusal or nothing. It is a nudge, not a control. | [Scope](../../threat-model.md#scope) |
