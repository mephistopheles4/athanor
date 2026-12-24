# AGENTS.md — athanor

athanor runs a repo's tests on the tracked files in the working tree,
uncommitted edits included, inside a fresh Docker container, and keeps a
machine-wide limit on how many runs go at once. Its package, `@mephistopheles4/athanor`, is tested on Node 24, the lowest version it supports, and on 26 on Linux. Its command is
`athanor`. Words used here are defined in [GLOSSARY.md](GLOSSARY.md); the
decisions are in [docs/adr/](docs/adr/).

## Rules for changes

- **No runtime dependencies.** `package.json` has no `dependencies`. Node's own
  modules only (ADR 0001).
- **No shell, ever.** Every child process is started with an argument array
  and `shell: false`. Never build a command string, and never use `exec`,
  `execSync`, or `execFile` with a shell. `scripts/check-source.mjs` fails the
  build on any of these (ADR 0002).
- **The core never prints, exits or registers signal handlers.** It takes
  options, returns results, and reports progress through a callback. Only
  `src/cli.ts` prints, sets the exit code and handles signals (ADR 0003).
- **The public interface is stable.** The JSON fields, the exit codes, the
  flags, the configuration keys and the environment variables are athanor's
  public interface. A removal, or a change in what one means, bumps `schema`
  and the package's major version. An addition bumps neither. Exceptions
  are the owner's decision and sit in ADRs (0017, 0021, 0023, 0038). Among them, a
  form that ran something other than what it named may be fixed without a
  bump (ADR 0023).
- **Nothing reaches `athanor run`'s test container but the snapshot and `ATHANOR_GRACE_LIMIT`.**
  No `-v`, `--mount`, `--privileged`, and `--network none` (ADR 0016). The container drops every capability
  with `--cap-drop ALL` and gets six back with `--cap-add`: `CHOWN`,
  `DAC_OVERRIDE`, `FOWNER`, `KILL`, `SETUID` and `SETGID`. The only
  `-e` are `ATHANOR_GRACE_LIMIT` and the ten proxy names, each set empty to
  block a value the Docker CLI would otherwise add: `HTTP_PROXY`, `http_proxy`, `HTTPS_PROXY`, `https_proxy`, `FTP_PROXY`, `ftp_proxy`, `NO_PROXY`, `no_proxy`, `ALL_PROXY` and `all_proxy`. Each is
  written `-e NAME=` and never `-e NAME`, which would copy the host's value in. The boot script also prints one line,
  `athanor-work <path>`, on stderr before the marker (ADR 0023); the run strips it. With a base, the base's history rides in the snapshot's own stream, and one of two fixed base boot scripts replaces only the boot script's git block (ADR 0032).
- **`athanor serve`'s container is its own, in `src/serve-settings.ts`** (ADR 0034).
  `src/container-settings.ts` does not change for it. It gets the working tree as
  `--mount type=bind,...,readonly` at the image's `WORKDIR`, one
  `--mount type=volume,dst=<WORKDIR>/<path>` for each `writable` folder, `--network bridge`
  and one `-p 127.0.0.1::<port>` (or `-p 127.0.0.1:<host port>:<port>`), and no
  `ATHANOR_GRACE_LIMIT`. It keeps `--cap-drop ALL` with the same six `--cap-add`,
  `--security-opt no-new-privileges`, the limits and the ten `-e NAME=` proxy
  blanks, and has no other `-e`, no `-v`, no `--privileged` and no host network.
  `SERVE_BOOT` is fixed text; nothing is interpolated into it. The published
  address must be 127.0.0.1, and `serve` refuses an engine off this machine, even
  with `allowRemoteDocker`. A second, short-lived container checks that each
  `writable` folder is a folder the image's user can write: no mount,
  `--network none`, and the same caps, limits and proxy blanks.
- **The archive step carries the tree as committed.** Every `git archive` runs
  in athanor's own git folder, with `-filter` on every path and pinned line
  endings, global attributes file and file modes. That folder's `git init` and every
  archive drop `GIT_COMMON_DIR` and `GIT_WORK_TREE`, so neither places
  another repository there. The host's other git settings apply (ADR 0038).
  A change here is security-sensitive work.
- **A user-facing accepted threat class has a README line.** A change that
  adds or changes an accepted class a user has to act on or know about also
  adds or changes its line in the README's "What athanor doesn't protect you
  from". A class that stays in the threat model alone, as the release and CI
  class does, says so in its own text. The threat model stays the record; the
  README line names the class of threat and what the user can do, never the
  steps of a path.
- **Messages use plain words.** Each says what happened and, for a warning or
  an error, what to do next.
- **Every refusal names its way out.** Each refusal a tool, script or hook here prints says what failed and then, on a `NEXT:` line, what to do instead, as the pact cleaner's `REFUSED` and `NEXT:` lines do; a `NOTE:` line may sit between them. A hook's deny reason, which the harness shows as one text, says both in it. A new refusal comes with its next step, or the refusal test fails. Here the type check (`athanor run types`) fails an `AthanorError` with no next step, since its `next` is required; `test/fast/cli.test.ts` holds the CLI's `NEXT:` line and the `next` field, and `test/fast/agent-guard.test.ts` holds the hook's deny reason and `test/run.mjs`'s refusals, a bad tier among them, to a `NEXT:` line.
- **Source files use LF line endings** (`.gitattributes`). The container's
  boot script is passed to `sh -c` and breaks on a carriage return.
- **Tables of contents.** After a heading change in any doc, run
  `node scripts/toc.mjs`; it writes only the docs that need a table. It needs
  its packages: run `npm ci --prefix pact/deps --ignore-scripts` once per
  checkout and after each update of `pact/deps`. The flag matters: npm doesn't
  read the root `.npmrc` for that folder.
- **The contents script is a copy** (ADR 0046). To update it, copy
  `docs/toc.mjs`, `pact/deps/package.json` and `pact/deps/package-lock.json`
  from one commit of `mephistopheles4/the-pact`, name that commit on the
  script's Source line, and read the changes closely. Check on npm that each
  changed package version is at least 7 days old, and say so in the pull
  request; if one isn't, wait or take an older commit. Edit none of the three
  here. Package updates come only with such a refresh: Dependabot's weekly
  updates leave `pact/deps` out, and a bot pull request that changes it is
  closed, not merged. If it is a security update, refresh from the-pact, or
  tell the owner when the-pact has no fix yet.

## Running the tests

**An agent session runs the tests through athanor** (ADR 0024), with the
repo's own `athanor.json`: `athanor run fast` for the fast tier,
`athanor run types` for both type checks, `athanor run check` for the source
check; add `--untracked` for new files not yet added to git. The docker tier
stays on the host, `node test/run.mjs docker`: it needs a Docker engine,
which never reaches the container. A hook in `.claude/settings.json` refuses
a host `node test/run.mjs fast` while athanor is installed. When athanor
can't run (no Docker, or a run that ends 124, 125 or 137), rerun on the host
with `--host-fallback='<reason>'`, the reason short and in plain words, and
name the fallback in your report. A change to `.claude/settings.json` or
`.claude/hooks/` runs on the next shell call of every agent session that
checks it out.

Run `npm ci --ignore-scripts` first, once per worktree: it installs the
compiler from the lockfile (ADR 0018) and runs no package's install scripts,
as CI does. The repo's `.npmrc` turns install scripts off for every npm command
run in the repo, `pack` and `publish` included but global installs excepted (npm
skips the project file for those), so every pack builds `dist/` first
(`node scripts/build.mjs`); [the release steps](docs/releasing.md) show
the hand publish. Then one runner, named tiers, from the repo root:

- `node test/run.mjs fast` — a fake Docker and real git in temporary repos.
  Runs anywhere Node 24 or later, git and `tar` run (Linux, macOS, and Windows
  10 and later).
- `node test/run.mjs docker` — real Docker with a small Alpine fixture. Needs a
  Docker engine.
- `node node_modules/typescript/bin/tsc -p test/tsconfig.json` — the type check
  of the tests (no emit). `tsc -p tsconfig.json --noEmit` checks `src/`.
- `node scripts/check-source.mjs` — the source check (no shell use). It reads
  every JavaScript and TypeScript source file, not `dist/`.

A test waits for the event, never for a time (ATH-36). It waits with `until`
or `comes` from `test/wait.ts`, which give up only after 90 seconds and say
what never came. To show that nothing more happens, it makes a later event
happen on the same path and checks nothing came first; to show that something
does not wait, it holds the slow part back (`heldOpen()`, `holdUntil`) instead
of timing it; and a clock the product reads goes in as an `@internal` option.
No test sleeps, reads a stopwatch, or sets a deadline of its own, and every
synchronous child process starts through `bounded`, which fails the test if
the child runs past its limit. Only the fakes
pace themselves, through `pace`. `test/fast/test-hygiene.test.ts` refuses a
break of these rules in any file under `test/`, the runner `test/run.mjs`
aside, and no file is exempt.

The tests run the compiled output in `dist/`. Each tier first clears `dist/`
and builds it (`scripts/build.mjs`); a compile error ends the run with
`result: <tier> fail`. Because each run clears `dist/`, run one test run at a
time in a worktree. The tests and the fake Docker are `.ts` files with erasable
syntax only, which Node runs directly. They import the core as `#dist/...`
(`package.json` `imports`), which is `dist/` at run time and `src/` for
`test/tsconfig.json`, so that the type check sees the test-only options (marked `@internal`, ADR 0003).

CI runs zizmor on the workflows, the workflows' own rules
(`scripts/check-workflows.mjs`: every checkout's `persist-credentials: false`,
no Actions cache, no registry `.npmrc`, no npm token, no secret, a workflow
with `id-token: write` starting only on a push of tags `v*` or a
`workflow_dispatch` with no inputs, no checkout in the
job that names `environment: npm`, `--tag` on every `npm stage publish`, and
no `npm publish`, `npm dist-tag` or `npm stage approve`), a check that install scripts are off and
every package in both lockfiles resolves from the public registry, `npm ci` and `npm audit
signatures` for the root and for `pact/deps`, a strict `tsc` check of `src/` and of
`test/` (`test/tsconfig.json`, no emit), `node --check` on every `.mjs` file,
the source check, both tiers, a pack-and-install check that builds before
it packs, compares the packed `dist/` with a rebuild, checks the packed file's
contents and type-checks an import of the package by its name, and last the table-of-contents check, on Linux.
Node 26 runs in the Linux `suite` job alone; the rest runs on 24. The ruleset requires `ci`, which waits for the Linux jobs. A macOS job, `ci-macos`, adds the lock probe and drops zizmor, the
workflows' own rules and the docker tier. Every test sets its own `ATHANOR_HOME` and name
prefix, so tests never touch a live machine's slots, configuration or image
marks.

Each test is named by the claim it backs, such as `F5`. The claims are in the `04-claims-<area>.md` files under [docs/spec/](docs/spec/README.md); a new claim takes its area's own group, as the spec index says, and `test/fast/spec-parts.test.ts` fails a claim that links no test titled by its id and says no other way it is checked. `ci-windows` runs the type check of the tests, the table-of-contents check and the fast tier on Windows (`T14`); the docker tier on Docker Desktop (`K5`) stays the owner's by hand. `ci-macos` is the only Mac evidence. On a docs-only diff the source check is a carried-over CI gate, not a check of its own.
## Releases

Merging release-please's pull request is the release
([ADR 0045](docs/adr/0045-merging-the-release-pull-request-is-the-release.md)):
it makes the `v*` tag and the GitHub release, and starts
`.github/workflows/release.yml` on the tag, which stages the version on npm. The
owner makes it live there ([ADR 0019](docs/adr/0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md),
[ADR 0035](docs/adr/0035-a-tag-starts-staging.md), [the release steps](docs/releasing.md)).
The version bump is release-please's pull request
(`.github/workflows/release-please.yml`, `release-please-config.json`), which
reads the pull request titles merged since the last release; `pr-title.yml`
(`scripts/check-pr-title.mjs`) fails a title that is no Conventional Commit
and a version move from any other pull request (a mistake guard, not a
required check). Title a pull request
`<type>(ATH-<n>): ...`, as [the tracker rules](docs/agents/issue-tracker.md)
say. A change to `release-please.yml`, its config or the title check is
security-sensitive work too, since it decides what the owner's release
merges.
A change to `release.yml`, or to any
script, test or dev package it runs, is security-sensitive work: among them
`scripts/check-pack.mjs`, `scripts/check-release-ref.mjs`,
`scripts/check-workflows.mjs`, `scripts/build.mjs`,
`scripts/check-source.mjs`, `test/run.mjs` with the fast tier, and the
compiler in `package-lock.json`. So is a bot pull request
that moves an action SHA in `release.yml`, and a hand change to its
`node-version`, which the update bot never moves: the pull request names each
release and its date, at least 7 days old.

## The tracker

Issues are on Linear (team `ATH`, project `athanor`); pull requests stay on
GitHub, `mephistopheles4/athanor`. A bare "issue N" in this repo is an older
GitHub issue there. Before you read or post to the tracker,
read [the issue tracker rules](docs/agents/issue-tracker.md), including whose
text counts. Labels: [triage labels](docs/agents/triage-labels.md).

Read changes to `docs/spec/` closely. At Design, propose the edit to the spec documents in a draft pull request; keep a change's acceptance claims, measures and ticket cut on its Linear item until they are built. A change edits only what it makes false in a spec, and adds an ADR for a choice that is hard to reverse.

## Security

The threat model is [docs/threat-model.md](docs/threat-model.md), boundaries
first. Read it before you rule on a security finding. A change that alters a
defence it names updates it in the same pull request. The list of sensitive
work is [docs/sensitive-work.md](docs/sensitive-work.md). Report a hole
privately, as [SECURITY.md](SECURITY.md) says.
