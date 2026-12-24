# 0046. The contents script runs npm packages

Date: 2026-12-24 · Status: accepted, on the owner's merge · Amends: 0018 · Source: ATH-40

`scripts/toc.mjs` is a copy of the-pact's `docs/toc.mjs`. That script now reads
Markdown with npm packages, which it loads from `pact/deps` at the repo root.
Until now the compiler was the one npm package that ran here (0018).

## Decision

- athanor takes the script with its packages. `scripts/toc.mjs`,
  `pact/deps/package.json` and `pact/deps/package-lock.json` are copied from one
  the-pact commit, which the script's Source line names. Only that line differs.
- The packages stay out of the root `package.json`, so the published package
  still has no dependencies (0001) and holds none of them.
- CI installs them in each job that runs the contents check, from the lockfile
  and with install scripts off, after the tests and the pack
  check. The jobs that check the root lockfile's registry and signatures check
  this one too.
- They change only when the copy is refreshed. Dependabot's weekly updates leave
  `pact/deps` out, because a bump here would break the match with the-pact.
- Nothing in athanor's own test container uses them: `fast`, `types` and
  `check` need no network, as before. The release workflow doesn't install them.

## What this gives up

- **The contents check needs an install.** A fresh checkout needs the npm
  registry, or npm's cache, once before the script runs, and again after each
  update of `pact/deps`.
- **More packages than the script loads.** The list is the-pact's whole one:
  20 direct packages, of which the script loads five. Trimming it would end the
  plain copy.
- **Some of the unused packages ask for Node 24.15 or later.** athanor supports
  24.0, where npm warns about them and still installs. The five that the script
  loads run on any Node 24.
- **No 7-day wait here.** The release-age rule is Dependabot's, so whoever
  refreshes the copy checks that each changed version is at least 7 days old
  (`AGENTS.md`). For this copy, all 96 were at least 10 days old on 2026-12-24.

Staying on the old copy was turned down: its refusals name no next step, and it
would drift further from the-pact with each fix there.

## Revisit

- If the-pact gives the script a package list of its own.
