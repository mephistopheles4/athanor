# Claims: checks and release

Each claim names the tests titled by its id, or how it is checked without one. The [philosophy](01-philosophy.md), [design patterns](02-design-patterns.md) and [modules](03-modules.md) cover all of athanor.

## The build and the source check

**T4.** A compile error fails the build, which clears `dist/` first, and the test runner then ends with `result: <tier> fail` and a non-zero exit. Test: [`toolchain.test.ts`](../../test/fast/toolchain.test.ts).

**T5.** The source check fails on a shell use, a `shell` option that is not `false`, a shell set by assignment, or `exec` imported or called, in a `.ts`, `.mts`, `.cts`, `.tsx` or `.jsx` file as in JavaScript, and names the file and line. Test: [`toolchain.test.ts`](../../test/fast/toolchain.test.ts).

**T13.** The boot scripts in the compiled output have LF line endings, with no carriage return. Test: [`toolchain.test.ts`](../../test/fast/toolchain.test.ts).

## The test runner and the agent hook

**H1.** While athanor is installed, the agent hook refuses a host `node test/run.mjs fast` from Bash or PowerShell, also after `;`, `&&`, PowerShell's `&` or `nohup`, or with a backslash path, and finds athanor through a relative PATH entry too. The refusal names `athanor run fast` and what to do when athanor can't run it, and offers no host run. Test: [`agent-guard.test.ts`](../../test/fast/agent-guard.test.ts).

**H2.** The hook stays silent, and so leaves the call to the owner's own rules, when athanor is missing, for the docker tier, a fast run with a named `--host-fallback=`, `athanor run fast`, a command that only quotes the runner, other commands and tools, and input that is not JSON. Test: [`agent-guard.test.ts`](../../test/fast/agent-guard.test.ts).

**H3.** The runner takes `--host-fallback=<reason>` on the fast tier only and prints it as `host fallback: <reason>`. It refuses with exit 2 and a `NEXT:` line, never echoing the reason, a flag without `=`, an empty reason, a reason over 80 characters, with a word over 24 or with a character outside plain words, an unquoted reason that reached it as several arguments, the flag on the docker tier, and an unknown tier. Test: [`agent-guard.test.ts`](../../test/fast/agent-guard.test.ts).

## Node lines and the required check

**NV1.** CI runs athanor's checks on Node 24 and 26 on Linux, and on Node 24 alone on macOS and Windows; no job runs Node 26 on macOS or Windows. Checked in CI: the `suite (node 24)`, `suite (node 26)`, `ci-macos` and `ci-windows` jobs of `ci.yml`, on every pull request and push to `main`; NV4 holds which job runs which line.

**NV3.** The required check `ci` passes only when every job it needs, `workflows` and `suite`, ended `success`, and goes red when one failed, was skipped or was cancelled. Checked by hand: once, in [pull request 119](https://github.com/mephistopheles4/athanor/pull/119), where one throwaway commit failed a step on the Node 26 leg alone and another set `if: false` on `suite`, and `ci` went red naming `failure` and then `skipped`; NV4 holds its shape since.

**NV4.** The floor in `engines.node`, `@types/node`'s major, every `node-version` in `ci.yml` and `release.yml` and the test image's `FROM` line agree, and only `suite`, on Linux, adds one newer line. `ci` keeps the shape that fails closed: `if: always()`, every job but `ci-macos` and `ci-windows` in its `needs:`, no checkout, setup-node or `permissions:`, and no `continue-on-error` on a job it needs or its steps; a layout the test cannot read fails it. Test: [`node-lines.test.ts`](../../test/fast/node-lines.test.ts).

**NV5.** The type checks refuse an API that only a Node line newer than the floor declares, because `@types/node` and `lib` stay at the floor. Checked by hand: once, in [pull request 119](https://github.com/mephistopheles4/athanor/pull/119), where a scratch file in `src/` that used `util.isPartialDeepStrictEqual`, added in Node 26, failed `athanor run types --untracked` with TS2724.

## The pack check

**R1.** The pack check passes a tarball that holds only `bin/*.mjs`, the `.js`, `.mjs`, `.d.ts` and `.d.mts` files directly under `dist/`, `README.md`, `LICENSE` and `package.json`, with `dist/index.d.ts`. Any other entry, a directory entry included, a missing `dist/index.d.ts` or a file that is not a tarball fails it, and it names what it refused. Test: [`release.test.ts`](../../test/fast/release.test.ts).

## The workflow rules

**R2.** The workflow check fails, naming the file and line, on a checkout without `persist-credentials: false`, a setup-node without `package-manager-cache: false` or with `cache` or `registry-url`, any cache action, a step or `with:` in flow style, an npm token, or any read of `secrets`. It reads `.yml` and `.yaml` files, and action names and input keys in any case. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**F6.** Every `npm stage publish` in a workflow carries `--tag`, on its own line or a continuation line; a `--tag` in a later command or an echo does not count. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**F7.** The job that names `environment: npm` has no checkout, and no workflow runs `npm publish`, `npm dist-tag` or `npm stage approve`; an echo or a comment that mentions one is not a command. This repo's own workflows keep every rule of the workflow check. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**F8.** A workflow that names `id-token: write` starts only on a push of tags `v*`, with no other key under `push` and no other tag pattern, and by at most a `workflow_dispatch` with no inputs named after it. Any other event fails. Test: [`release.test.ts`](../../test/fast/release.test.ts).

## The release checks

**F1.** The release ref check accepts `X.Y.Z` and `X.Y.Z-rc.N`, whole numbers without leading zeros and N at least 1, and refuses every other version form, naming it and the two allowed forms. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**F2.** The release ref check refuses a ref that is not a tag, a tag that is not `v` plus `package.json`'s version, and a missing or unreadable `package.json`. It reads only its two arguments, never the environment. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**F5.** The publish job stages only when the version in the tarball's `package/package.json` equals its file name's and the tag's, and takes the dist-tag from that version alone, `latest` for `X.Y.Z` and `next` for `X.Y.Z-rc.N`. Any other tarball, such as one with two manifests, an entry outside `package/` or a manifest that is a link, stops it before npm with no tarball text printed; this is proven on Linux, and skipped on macOS and where there is no `sh`. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**CR5.** A release run goes on only when the owner started it, or when the workflow's own token did by `workflow_dispatch` on a `vX.Y.Z` tag. A release candidate's tag, a push and a branch are refused to that token, and everything is refused to any other account. It guards against mistakes: any workflow in the repo with `actions` write starts a run under that token's name. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**CR6.** A release run waits for the `ci` run on its commit, looking every 30 seconds and 60 times at most, and goes on only when that run passed. A run that ended any other way stops it at once, with a `NEXT:` line. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**CR7.** When release-please has made a release, a job that holds `actions: write` and no other permission starts `release.yml` once on the release's tag, by the tag's full name; a refused start fails the job with a `NEXT:` line. Test: [`release.test.ts`](../../test/fast/release.test.ts).

**CR8.** Merging the release pull request makes the tag and the GitHub release, moves the label and starts `release.yml`, with no other step. Checked by hand: by the owner at each release (`docs/releasing.md`, step 2), since only a real merge shows it.

## The pull request title check

The repo squash-merges, so a pull request's title is the commit subject release-please reads to choose the next version (ATH-28). The check is a mistake guard, not a required check.

**CR1.** The title check passes a Conventional Commit title, a type from `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` or `test`, with an optional scope, and refuses any other title, such as `ATH-28: ...` or `Bump ...`, with a `NEXT:` line. Test: [`pr-title.test.ts`](../../test/fast/pr-title.test.ts).

**CR2.** A title that marks a major with `!` passes only when the owner's account set it, as its author or by the last rename to that title. Test: [`pr-title.test.ts`](../../test/fast/pr-title.test.ts).

**CR3.** The title check refuses a body, or a commit's body, that carries what release-please would read past the title: a `BREAKING CHANGE` note, a `Release-As` footer, an override or nested-commit block, or a line marked with `!`. Test: [`pr-title.test.ts`](../../test/fast/pr-title.test.ts).

**CR4.** Only release-please's pull request, from its branch in this repo, moves the version in `package.json`, `package-lock.json` (both of its versions) or `.release-please-manifest.json`, and only by one patch, minor or major step; only a pull request the owner's account opened changes `release-please-config.json`. Test: [`pr-title.test.ts`](../../test/fast/pr-title.test.ts).

## The spec check

**SP1.** `docs/spec/` holds the philosophy, the design patterns, the modules and one or more `04-claims-<area>.md` files, each listed in the spec index, and nothing else; and every claim links each test file whose test or subtest is titled by its id, or, with no such file, says `Checked by hand:` or `Checked in CI:` and how. The check reads one way, from a claim to its tests. Test: [`spec-parts.test.ts`](../../test/fast/spec-parts.test.ts).

**SP2.** The spec check passes a well-formed tree: two ids on one title, an id on a subtest, a title on the line after `test(`, a link with a line anchor, a claim over two lines, and a claim checked by hand or in CI. Test: [`spec-parts.test.ts`](../../test/fast/spec-parts.test.ts).

**SP3.** The spec check names each fault and what to do about it: a missing index or section, a document not listed, a folder or other file in `docs/spec/`, a missing document, no claims file, a line that starts like a claim but cannot be read as one, a claim with no test and no other check, a linked file with no test titled by the id, a test file titled by the id that the claim does not link, a linked file that does not exist, and an id defined twice. Test: [`spec-parts.test.ts`](../../test/fast/spec-parts.test.ts).

