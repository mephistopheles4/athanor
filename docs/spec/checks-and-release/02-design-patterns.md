# Checks and release design patterns

<!-- toc -->

- [Build before every use](#build-before-every-use)
- [Install scripts off, and checked](#install-scripts-off-and-checked)
- [No shell, checked in the source](#no-shell-checked-in-the-source)
- [One runner, named tiers](#one-runner-named-tiers)
- [An agent's fast runs go through athanor](#an-agents-fast-runs-go-through-athanor)
- [Workflows read as lines](#workflows-read-as-lines)
- [The workflow rules](#the-workflow-rules)
- [Two Node lines, held together by a test](#two-node-lines-held-together-by-a-test)
- [One required check that fails closed](#one-required-check-that-fails-closed)
- [The pack is checked against a rebuild](#the-pack-is-checked-against-a-rebuild)
- [The release checks before it builds, and only stages](#the-release-checks-before-it-builds-and-only-stages)
- [Updates wait, and pins move by hand](#updates-wait-and-pins-move-by-hand)
- [Refusals name their way out](#refusals-name-their-way-out)

<!-- /toc -->

## Build before every use

`scripts/build.mjs` clears `dist/` and compiles `src/` with the repo's own
`tsc`, started as Node with `shell: false`. The test runner calls it before
each tier, and every pack, in CI, in the release workflow and in the owner's
hand steps, runs it as an explicit step first. No test or package uses a stale
build. Because each build clears `dist/`, a worktree runs one test run at a
time. The tests are `.ts` files with erasable syntax, which Node runs
directly, and they import the core from `dist/` as `#dist/...`.
`test/tsconfig.json` maps the same names to `src/`, so the type check of the
tests sees the test-only options the shipped declarations leave out.
[Install scripts off](../../adr/0018-typescript-compiled-to-dist-with-install-scripts-off.md)

## Install scripts off, and checked

The repo's `.npmrc` holds `ignore-scripts=true` and nothing else, so no npm
command in the repo runs a package's install scripts, and `pack` and `publish`
skip `prepack`. CI also passes `--ignore-scripts` to `npm ci`, and before the
install checks that npm reads the file, that the registry is the public one,
that `.npmrc` holds only comments and that line, and that every package in the
lockfile resolves from the public registry. `npm audit signatures` follows the
install. The global install of the packed tarball passes the flag itself,
because npm skips the project file there.
[Install scripts off](../../adr/0018-typescript-compiled-to-dist-with-install-scripts-off.md)

## No shell, checked in the source

`scripts/check-source.mjs` reads every JavaScript and TypeScript file under
`bin/`, `src/`, `scripts/` and `.claude/hooks/`, each file as a whole, and
fails on a `shell` option that is not `false`, a shell set by assignment, and
`exec` or `execSync` called or imported. It runs in CI, in the release check
job and as `athanor run check`. [No shell](../../adr/0002-no-shell.md)

## One runner, named tiers

`node test/run.mjs fast` runs the fast tier, a fake Docker and real git in
temporary repos; `node test/run.mjs docker` runs the docker tier against a
real engine. An optional filter picks test files by part of their name. The
runner builds first, drops `ATHANOR_CONFIG` so no machine's configuration
reaches a test, runs one test file per CPU, and ends with
`result: <tier> pass` or `result: <tier> fail`. Each test sets its own
`ATHANOR_HOME` and name prefix, so files run side by side and never touch a
live machine's slots. Each top-level test is titled by the claim it backs.
[Running the tests](../../../AGENTS.md#running-the-tests)

## An agent's fast runs go through athanor

The repo's `athanor.json` runs the fast tier, both type checks and the source
check in a container built from `test/container/Dockerfile`, Node 24 on
Alpine with the compiler installed from the lockfile. A PreToolUse hook in
`.claude/settings.json` reads every Bash and PowerShell call as data and
refuses a host `node test/run.mjs fast` while athanor is installed. Its
refusal is fixed text that names `athanor run fast` and the way out:
`--host-fallback='<reason>'`, which the runner takes on the fast tier alone,
checks for plain words, and prints. The hook fails open on any error, never
answers with an explicit allow, and is silent when athanor is missing. It
looks for athanor on PATH, relative entries included, and on Windows runs
Node on the package's `bin/athanor.mjs` in place of the `.cmd` shim. The docker
tier stays on the host, because it needs an engine.
[Agent hook](../../adr/0024-a-hook-holds-agent-fast-runs-to-athanor.md) ·
[Programs on PATH](../../adr/0038-guards-against-the-owners-own-machine-are-cut.md)

## Workflows read as lines

`scripts/check-workflows.mjs` and `test/fast/node-lines.test.ts` read the
workflow files line by line, with no YAML package. Each reads block style
only and refuses a flow-style step or input, so a layout it cannot read is a
failure. Both are mistake guards: the owner's review of a workflow change is
the control. [Two Node lines](../../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)

## The workflow rules

Every workflow keeps `persist-credentials: false` on each checkout,
`package-manager-cache: false` and no `cache` or `registry-url` on each
setup-node, no cache action, no npm token and no secret. A workflow with
`id-token: write` starts only on a push of tags `v*`, the job that names
`environment: npm` has no checkout, every `npm stage publish` carries `--tag`,
and no workflow runs `npm publish`, `npm dist-tag` or `npm stage approve`.
`check-workflows.mjs` holds these in CI and in the release. Actions are pinned
by full SHA, and zizmor lints the workflows.
[Staged releases](../../adr/0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md) ·
[A tag starts staging](../../adr/0035-a-tag-starts-staging.md)

## Two Node lines, held together by a test

`engines.node` names the floor, `>=24`. `@types/node` keeps major 24 and both
TypeScript configurations keep `target` and `lib` at `es2024`, so the type
checks refuse an API that only a newer line has. In `ci.yml`, `suite` runs the
matrix `['24', '26']` on Linux with `fail-fast: false`, `ci-macos` and
`ci-windows` run `'24'`, and `workflows` runs once, on 24. The release pins an
exact 24 release, and the test image is `node:24-alpine`. The Node lines test
fails when any of these drifts from the floor.
[Two Node lines](../../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)

## One required check that fails closed

`main`'s ruleset requires one check, `ci`. The `ci` job needs `workflows` and
`suite`, runs with `if: always()`, and fails unless every result it reads
through `env:` is `success`. Without `if: always()`, a failed job would skip
`ci`, and GitHub counts a skipped required check as passing. `ci-macos` and
`ci-windows` do not block a merge; the release waits for the whole run.
[Two Node lines](../../adr/0040-two-node-lines-the-floor-and-the-newest-lts.md)

## The pack is checked against a rebuild

CI clears `dist/`, builds, packs, and checks the tarball with
`scripts/check-pack.mjs`: only `bin/*.mjs`, the compiled files directly under
`dist/`, `README.md`, `LICENSE` and `package.json` may ship, with
`dist/index.d.ts`. It then compares the packed `dist/` with a fresh build,
installs the tarball into a temporary prefix, checks `athanor --version`, and
type-checks a file that imports the package by name and cannot name a
test-only option. The release check job runs the same pack check on what it
stages. The rebuild uses the same compiler, so it cannot see a hijacked one.
[Release and CI](../../threat-model.md#release-and-ci)

## The release checks before it builds, and only stages

The release workflow's `check` job refuses, before any repo code runs, a ref
that is not a `v*` tag, an actor that is not the owner, a commit that is not
`main`'s head or behind it, and a commit with no green `ci` run on `main`.
After the checkout, `scripts/check-release-ref.mjs` requires the tag to be
`v` plus `package.json`'s version, in one of the two release forms. The job
installs the compiler, runs the workflow rules, both type checks, the source
check and the fast tier, checks that the version is new on npm, then builds
and packs once. The `publish` job never checks out the repo: it takes the dist-tag from
the version inside the tarball and stages exactly that tarball. The owner's
steps are in [the release steps](../../releasing.md#later-releases-through-the-workflow).
[A tag starts staging](../../adr/0035-a-tag-starts-staging.md)

## Updates wait, and pins move by hand

Dependabot proposes action and dev-package updates weekly, 7 days after a
release, security updates excepted. It keeps exact pins exact and never
moves `@types/node` or `typescript` to a new major; `@types/node`'s major
moves only with the floor. It moves an action's SHA, never a `node-version`:
the owner moves the release's Node pin by hand to a release at least 7 days
old. [Releases](../../../AGENTS.md#releases)

## Refusals name their way out

Every refusal of the build, the source check, the workflow rules, the pack
check, the release ref check and `test/run.mjs` prints what failed, then a
`NEXT:` line with what to do. The hook's deny reason says both in one text.
[Rules for changes](../../../AGENTS.md#rules-for-changes)
