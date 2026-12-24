# Releasing

Merging release-please's pull request is the release (ADR 0045): the merge
makes the `vX.Y.Z` tag and the GitHub release, which Zenodo archives, and
starts `.github/workflows/release.yml`, which stages the version on npm. It
goes live on npm only after your two approvals there: the `npm` environment,
then npm's own with two-factor authentication (ADR 0019). A
[release candidate](#a-release-candidate) starts with a tag you push instead,
and gets no GitHub release.

Only the owner does any step on this page.

<!-- toc -->

- [The settings a release relies on](#the-settings-a-release-relies-on)
- [Versions and dist-tags](#versions-and-dist-tags)
- [Logging in to npm](#logging-in-to-npm)
- [Each release](#each-release)
  - [A release candidate](#a-release-candidate)
- [If something fails](#if-something-fails)
- [Stop conditions and rollback](#stop-conditions-and-rollback)
- [Testing an unreleased build locally](#testing-an-unreleased-build-locally)
- [Upkeep](#upkeep)
- [What to know](#what-to-know)

<!-- /toc -->

## The settings a release relies on

None is in the repository's files.

| Setting | Value |
| --- | --- |
| Ruleset `main` | a pull request with code owner review, and the `ci` check |
| Ruleset "Tags never move" | every tag (`~ALL`), restricts updates and deletions, no bypass |
| Rulesets on creating tags | none: one would refuse the tag the merge makes |
| Immutable releases | on (Settings, General, Releases) |
| Actions | may create and approve pull requests, for the release pull request |
| Environment `npm` | you as the only required reviewer; one tag policy `v*` and no branch policy; administrators may not bypass; "Prevent self-review" off, since you are the only reviewer; no secrets or variables |
| npm package | publishing access "Require two-factor authentication and disallow tokens"; one trusted publisher: `mephistopheles4/athanor`, workflow `release.yml`, environment `npm`, stage publish only |

Check them before you merge a release pull request, with your own gh login,
which is the repo's admin; without admin rights, fields can come back empty.
Run `gh auth status` first: it must show your account, with the token in the
system keyring. Any other source is a stop: log out (`gh auth logout`) or
remove the `GH_TOKEN` or `GITHUB_TOKEN` variable, revoke that token on GitHub,
and log in again without `--insecure-storage`.

The commands on this page need gh, and either PowerShell 7.4 or later or a
POSIX shell. A block that differs between the two is given twice.

PowerShell:

```powershell
gh api repos/mephistopheles4/athanor/rulesets --jq '.[] | select(.target == "tag") | .id' | ForEach-Object { gh api "repos/mephistopheles4/athanor/rulesets/$_" --jq '{name, enforcement, include: .conditions.ref_name.include, exclude: .conditions.ref_name.exclude, rules: [.rules[].type], bypass: .bypass_actors}' }
gh api repos/mephistopheles4/athanor/immutable-releases --jq .enabled
```

POSIX shell (bash, zsh):

```sh
for id in $(gh api repos/mephistopheles4/athanor/rulesets --jq '.[] | select(.target == "tag") | .id'); do gh api "repos/mephistopheles4/athanor/rulesets/$id" --jq '{name, enforcement, include: .conditions.ref_name.include, exclude: .conditions.ref_name.exclude, rules: [.rules[].type], bypass: .bypass_actors}'; done
gh api repos/mephistopheles4/athanor/immutable-releases --jq .enabled
```

The first prints exactly one ruleset, "Tags never move": enforcement `active`,
include `["~ALL"]`, exclude `[]`, rules `update` and `deletion`, and bypass
`[]`. The second prints `true`. Then the environment:

```sh
gh api repos/mephistopheles4/athanor/environments/npm --jq '{name, can_admins_bypass, deployment_branch_policy, rules: [.protection_rules[] | {type, prevent_self_review, reviewers: [.reviewers[]?.reviewer.login]}]}'
gh api repos/mephistopheles4/athanor/environments/npm/deployment-branch-policies --jq '{total_count, policies: [.branch_policies[] | {name, type}]}'
```

The first prints:

- `name` `npm`, and `can_admins_bypass` `false`;
- `deployment_branch_policy` with `custom_branch_policies` `true` and
  `protected_branches` `false`;
- two `rules`: one of type `branch_policy` (its `reviewers` are empty and its
  `prevent_self_review` is `null`), and one of type `required_reviewers` with
  `prevent_self_review` `false` and `reviewers` exactly `["mephistopheles4"]`.

The second prints exactly `{"policies":[{"name":"v*","type":"tag"}],"total_count":1}`:
one policy, named `v*`, of type `tag`. Anything else is a stop: a `branch`
type, a second policy, a `main` policy left in, administrators allowed to
bypass, a reviewer other than you, or "Prevent self-review" on (you are the
only reviewer, so a run you start or re-run would become unapprovable).
Fix it in Settings and check again.

## Versions and dist-tags

A release version is `X.Y.Z` or `X.Y.Z-rc.N`, where X, Y, Z and N are whole
numbers without leading zeros and N is at least 1. Any other form
(`-beta.1`, `-rc.0`, `-rc.01`, `1.02.3`, `+build`, a leading `v`) is refused.

- `X.Y.Z` is a stable version. It is staged for the dist-tag `latest`, which
  a plain `npm install` of the package reads.
- `X.Y.Z-rc.N` is a release candidate. It is staged for the dist-tag `next`,
  and `latest` never moves to it.

The workflow takes the dist-tag from the version inside the tarball it stages,
not from the tag name, and stops if the two differ (ADR 0035). npm fixes the
dist-tag when a version is staged: `npm stage approve` takes no tag. Your look
in step 5, that the one staged entry is for this version and that the
`npm install` compare matches your local pack, is what binds the version npm
stages, and against code in `check` the dist-tag with it. The workflow's
tarball listing reads the archive as `tar` does, and a crafted archive can read
differently to npm. Against an action in `publish`, the summary's dist-tag line
is not evidence: see "Stop conditions and rollback".

## Logging in to npm

Log in only for a step that says so, from a new, empty folder outside any
checkout. npm takes a project `.npmrc` from the nearest parent folder that
holds a `package.json` or a `node_modules`, so check the folder first:

```sh
npm prefix
npm config get registry
npm login
```

`npm prefix` must print the folder itself, and the registry must be
`https://registry.npmjs.org/`. Otherwise, choose another folder. Your npm
account must require two-factor authentication for authorization and writes.
Log out straight after the step, whether or not it worked, which revokes the
session token and removes it from your npm configuration:

```sh
npm logout
npm whoami
```

`npm whoami` must fail. If it prints your name, you are still logged in.

## Each release

A step's `<tarball>` is the file name `npm pack` prints,
`mephistopheles4-athanor-<version>.tgz`. `<commit>` is the full hash of the
release pull request's merge commit. Every other name in angle brackets that
is not a version or an id is a new, empty folder outside any checkout.

1. **Merge the release pull request.** After each merge to `main`,
   `.github/workflows/release-please.yml` keeps it open, titled
   `chore(main): release <version>`. It moves `version` in `package.json`,
   `package-lock.json` and `.release-please-manifest.json` and adds the
   version's section to `CHANGELOG.md`, which becomes the release's notes. The
   version comes from the pull request titles merged since the last release:
   `feat` a minor, `fix` a patch, `!` a major.

   Your merge sends out a permanent, public record, so first:
   - run the checks of [the settings](#the-settings-a-release-relies-on);
   - check that nobody has made the version's tag already, since the release
     would land on that tag's commit:
     `git ls-remote origin refs/tags/v<version>` must print nothing. If it
     prints a tag, don't merge: see "If something fails";
   - read `git diff v<last-stable> origin/main`, after `git fetch origin`, for a
     secret, a personal detail or private text, where `v<last-stable>` is the
     last stable release's tag. Zenodo archives every file at the tag for good:
     rotate a secret, and take any of these out of the tree, before you merge;
   - note the pull request's head, `<head>`, then read its diff, which changes
     those four files and nothing else:
     `gh api repos/mephistopheles4/athanor/pulls/<n> --jq .head.sha`;
   - check its version and each `CHANGELOG.md` line against the titles merged
     since the last release: an override block added to a merged pull
     request's body, by its author or anyone who can write to the repo,
     changes both, and `pr-title` doesn't see it;
   - check that the pull request's title names that version and its description
     says the same as its `CHANGELOG.md` section, and that neither holds
     anything you wouldn't put on a permanent public record: release-please
     takes the version from the title and the notes from the description.

   If `ci` has not started on it, close and reopen it. When it is green, approve
   it and merge the head you read straight away:

   ```sh
   gh api -X PUT repos/mephistopheles4/athanor/pulls/<n>/merge-async -f merge_method=squash -f sha=<head>
   ```

   Never leave it approved and unmerged: the approval stays through later
   pushes, so another writer could add a commit and merge, which releases it.
   If GitHub refuses because the head moved, read the new head first.
2. **Check the GitHub release.** The `release-please` run on the merge commit
   makes the tag and the release, moves the pull request's label to
   `autorelease: tagged`, and starts `release`. This must print `<commit>`:

   ```sh
   git ls-remote origin refs/tags/v<version>
   ```

   Read the release:

   ```sh
   gh api repos/mephistopheles4/athanor/releases/tags/v<version> --jq '{name, draft, author: .author.login, assets: [.assets[].name], body}'
   ```

   `author` must be `github-actions[bot]`, `assets` `[]`, and `body` the
   version's `CHANGELOG.md` section.

   Within a few minutes, Zenodo's GitHub page, under your Zenodo account's
   settings, lists `v<version>` with a DOI. Its file listing shows one top
   folder, named after the first seven characters of the commit. If the tag or
   the folder names another commit, or the release reads otherwise, stop: see
   "If something fails". The record must also name the author and ORCID iD from
   `CITATION.cff`; if they are wrong, edit the record's metadata on Zenodo.
3. **Approve the `npm` environment.** `release` waits for `ci` on the commit,
   then tests and packs. When `check` has passed, read the run you are about to
   approve, whose id is in its page's address:

   ```sh
   gh run view <run-id> -R mephistopheles4/athanor --json headSha,headBranch,event
   ```

   `headSha` must be the whole of `<commit>`, and `headBranch` `v<version>`. The
   run page shows only a short hash, and the name `github-actions[bot]` on it
   proves nothing: any workflow in the repo can start a run under it. Check that
   the commit is on `main`, since the identity token is minted when you approve.
   It must print `0`:

   PowerShell:

   ```powershell
   git fetch origin
   git merge-base --is-ancestor <commit> origin/main
   $LASTEXITCODE
   ```

   POSIX shell (bash, zsh):

   ```sh
   git fetch origin
   git merge-base --is-ancestor <commit> origin/main
   echo $?
   ```

   Then read the diff since `v<last>`, the newest tag whose version went live
   on npm, an rc included:

   ```sh
   git diff v<last> <commit>
   ```

   Approve the deployment within 3 days of the check job, while its artifact
   lasts. If it has expired, reject the deployment and re-run the run on its
   tag.
4. Before logging in, in a clean checkout at that commit, build and pack.
   `npm --version` must match the `npm:` line of the check job's summary:
   11.19.1, the npm that Node 24.22.3 bundles, which the release jobs pin. If
   it doesn't, install that Node before you go on. No install, build or repo
   script runs after the login.

   PowerShell:

   ```powershell
   npm --version
   git status --porcelain
   npm ci
   node scripts/build.mjs
   New-Item -ItemType Directory <local>
   npm pack --pack-destination <local>
   node scripts/check-pack.mjs <local>/<tarball>
   ```

   POSIX shell (bash, zsh):

   ```sh
   npm --version
   git status --porcelain
   npm ci
   node scripts/build.mjs
   mkdir <local>
   npm pack --pack-destination <local>
   node scripts/check-pack.mjs <local>/<tarball>
   ```

   `git status --porcelain` must print nothing, and the pack check must pass.
5. Leave the checkout for a new, empty folder outside any checkout,
   [log in there](#logging-in-to-npm), and look. `<id>` is the stage id that
   the publish job's summary and `npm stage list` show.

   PowerShell:

   ```powershell
   Set-Location <outside>
   npm prefix
   npm config get registry
   npm login
   npm stage list @mephistopheles4/athanor
   npm stage view <id> --json
   New-Item -ItemType Directory <staged>, <staged-files>, <local-files>
   Push-Location <staged>
   npm stage download <id>
   Pop-Location
   tar -tzf <staged>/<tarball> > <staged>/entries.txt
   tar -tzf <local>/<tarball> > <local>/entries.txt
   git diff --no-index --exit-code <staged>/entries.txt <local>/entries.txt
   tar -xzf <staged>/<tarball> -C <staged-files>
   tar -xzf <local>/<tarball> -C <local-files>
   git -c core.autocrlf=false diff --no-index --exit-code <staged-files> <local-files>
   ```

   POSIX shell (bash, zsh):

   ```sh
   cd <outside>
   npm prefix
   npm config get registry
   npm login
   npm stage list @mephistopheles4/athanor
   npm stage view <id> --json
   mkdir <staged> <staged-files> <local-files>
   (cd <staged> && npm stage download <id>)
   tar -tzf <staged>/<tarball> > <staged>/entries.txt
   tar -tzf <local>/<tarball> > <local>/entries.txt
   git diff --no-index --exit-code <staged>/entries.txt <local>/entries.txt
   tar -xzf <staged>/<tarball> -C <staged-files>
   tar -xzf <local>/<tarball> -C <local-files>
   git -c core.autocrlf=false diff --no-index --exit-code <staged-files> <local-files>
   ```

   - The list must show exactly one staged entry, for this version.
   - `npm stage view` must show the integrity the **check** job's summary
     shows.
   - Check the dist-tag. The publish job's summary has a `dist-tag:` line,
     and it must be `latest` for `X.Y.Z` and `next` for `X.Y.Z-rc.N`. If
     `npm stage view <id> --json` shows the entry's dist-tag, it must equal
     the summary's. A difference is a stop: `npm stage reject <id>` (see
     "Stop conditions and rollback"). If the view shows none, compare the
     summary's line with the version and record on issue 88 that the view
     showed none; the first rc's approval waits for that answer.
   - The two entry lists must be the same, so the staged tarball holds
     exactly the entries the pack check passed in step 4. Every extracted
     file must be the same.
   - npm 11.19.1's `npm stage view` shows no manifest. Once the comparisons
     above pass, read the staged tarball's own `package.json`, then the
     checkout's, with the same command:

     PowerShell:

     ```powershell
     Get-Content -Raw <staged-files>/package/package.json | ConvertFrom-Json | Select-Object dependencies, optionalDependencies, peerDependencies, bundleDependencies, bundledDependencies, scripts, bin | ConvertTo-Json
     Get-Content -Raw <checkout>/package.json | ConvertFrom-Json | Select-Object dependencies, optionalDependencies, peerDependencies, bundleDependencies, bundledDependencies, scripts, bin | ConvertTo-Json
     ```

     POSIX shell (bash, zsh):

     ```sh
     node -e "const p=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));const o={};for(const k of ['dependencies','optionalDependencies','peerDependencies','bundleDependencies','bundledDependencies','scripts','bin'])o[k]=p[k]??null;console.log(JSON.stringify(o,null,2))" <staged-files>/package/package.json
     node -e "const p=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));const o={};for(const k of ['dependencies','optionalDependencies','peerDependencies','bundleDependencies','bundledDependencies','scripts','bin'])o[k]=p[k]??null;console.log(JSON.stringify(o,null,2))" <checkout>/package.json
     ```

     The five dependency fields must all be `null`. If any isn't, stop
     before approving: reject the entry, log out, and record it on issue 6
     for the owner's decision. `scripts` and `bin` print the same in both,
     because the file comparison above already passed: read them as what
     ships, not as a check of their own. A change to them in the repo shows
     in step 3's diff. The registry's own manifest, which a publish sends apart
     from the tarball, is first seen in step 7, after the version is live
     (accepted class "The release and CI supply chain").
   - Only npm, `tar`, `git`, your shell and, for the JSON read in a POSIX
     shell, `node -e` with the inline code above run here: nothing from the repo
     or from the extracted folders.

   Run this only after the integrity, `tar` and `package.json` checks above
   have passed. It unpacks the staged tarball as npm would install it, with
   install scripts, git dependencies and URL dependencies all off, and it
   must match the local pack file for file. This covers a tarball that
   `tar` and npm would read differently.

   PowerShell:

   ```powershell
   New-Item -ItemType Directory <npm-files>
   Push-Location <npm-files>
   npm prefix
   npm config get registry
   npm install <staged>/<tarball> --ignore-scripts --allow-git=none --allow-remote=none --no-save
   Pop-Location
   git -c core.autocrlf=false -c core.filemode=false diff --no-index --exit-code <npm-files>/node_modules/@mephistopheles4/athanor <local-files>/package
   ```

   POSIX shell (bash, zsh):

   ```sh
   mkdir <npm-files>
   (cd <npm-files> && npm prefix && npm config get registry && npm install <staged>/<tarball> --ignore-scripts --allow-git=none --allow-remote=none --no-save)
   git -c core.autocrlf=false -c core.filemode=false diff --no-index --exit-code <npm-files>/node_modules/@mephistopheles4/athanor <local-files>/package
   ```

   If anything differs, reject every staged entry with
   `npm stage reject <id>`, log out, and stop. Any other entry is an
   incident: revoke the trusted publisher. The one exception is an entry
   left by a run of yours that failed, as "If something fails" says.
6. Approve with two-factor authentication, then log out straight after:

   ```sh
   npm stage approve <id>
   npm logout
   npm whoami
   ```

   `npm whoami` must fail.
7. **Check what is live.** The version's npm page must show provenance naming
   this repo, the commit and the run, and
   `npm view @mephistopheles4/athanor@<version> --json` must show no
   `dependencies`, `optionalDependencies`, `peerDependencies`,
   `bundleDependencies` or `bundledDependencies` (`devDependencies` are not
   installed for users and may show), and the same `scripts` and `bin` as the
   local `package.json`. If it doesn't, unpublish the version while npm's
   unpublish policy allows it, else deprecate it at once; a deprecated
   version still installs. For either, [log in](#logging-in-to-npm) again, run
   `npm unpublish @mephistopheles4/athanor@<version>` or, if npm refuses,
   `npm deprecate @mephistopheles4/athanor@<version> "<reason>"`, and log out.
   An unpublished version number can't be published again. The version keeps
   its tag, its GitHub release and its Zenodo record, and the next release takes
   a new one.

   Then check the dist-tags, logged out, from a new, empty folder outside any
   checkout:

   ```sh
   npm view @mephistopheles4/athanor dist-tags --json
   ```

   `latest` must be the newest stable version, and for an rc `next` must be
   that rc. If an rc is on `latest`, see "Stop conditions and rollback".

### A release candidate

release-please makes none, and how an rc is versioned under it is open
(ATH-28): the `pr-title` check refuses a version move from any pull request but
release-please's own. Once its version is on `main` with `ci` green, run the
settings checks and step 3's ancestor check, then push the tag yourself, which
starts `release`:

```sh
git tag v<version> <commit>
git push origin v<version>
```

Go on from step 3; you started the run, not `github-actions[bot]`. Make no
GitHub release for it: the tag and the npm page are its record, and a GitHub
release would make a Zenodo record.

## If something fails

- **The `release-please` run failed and made no tag or release.** Read the run.
  If GitHub refused the tag, a ruleset on creating tags is back: delete it.
  Then re-run the failed run. Never push a stable version's tag yourself: it
  would start `release` once, and release-please's release a second time. Until
  the label has moved to `autorelease: tagged`, no next release pull request
  opens.
- **The release is made but `release` did not start.** Re-run the failed
  `start-release` job, or in Actions, `release`, Run workflow, pick the tag.
- **The tag or the Zenodo record names another commit, the release reads
  otherwise than step 2 says,** or a release or tag appears that follows no
  release pull request you merged. If its notes, or any file at its commit,
  hold a secret, rotate it first. Stop releasing, reject the deployment, and
  don't cite the DOI. Open a private security
  advisory on the repo (`SECURITY.md`), copy into it the release's id, author,
  tag and notes, and leave the release up as evidence. Find and remove the
  write access that made it.
- **A version's tag is there before you merge.** Someone else made it: treat it
  as the incident above, and don't merge. Once that write access is gone, and if
  the tag has no GitHub release, turn "Tags never move" off, delete the tag and
  turn the ruleset on again. A tag with a release can't be used again: release a
  later version.
- **No Zenodo record appears.** Open the Zenodo webhook's recent deliveries in
  the repo's settings and use Redeliver on the release event whose action is
  `published`. Never copy a delivery's address or payload into an issue or a
  session. The npm steps don't wait for it.
- **`check` failed.** Nothing was staged. Fix what the failed step names, then
  re-run the run on its own tag (Re-run all jobs), as long as the tagged commit
  is still on `main`. If the commit itself is at fault, the tag and the release
  stay: fix `main`, and the next release takes a new version. A Re-run from
  another account fails at `check`'s second step, but "Re-run failed jobs" on a
  failed `publish` skips `check` and so that step: only your approval of the
  environment stops it. Two tags close together can
  replace the older waiting run (the `release` concurrency group): re-run the
  older one on its tag.
- **`publish` failed before its stage step.** Nothing was staged. At the
  dist-tag step, find out why before you re-run: it stops only when the
  tarball's version, file name or tag disagree, and that is not a flake. If you
  can't explain it, record it on the tracker and stop.
- **`publish` reached its stage step.** Don't re-run it: that could stage a
  second entry. [Log in](#logging-in-to-npm) and run
  `npm stage list @mephistopheles4/athanor`. An entry is your failed run's only
  if it is the one staged entry, for that run's version, and its integrity in
  `npm stage view <id>` matches that run's check job summary. Reject it
  with `npm stage reject <id>` and release the next version. Any other entry is an incident: reject it and revoke the
  trusted publisher. Log out either way.

## Stop conditions and rollback

- **Stop and reject the staged entry** (`npm stage reject <id>`, then log out)
  if its dist-tag, or the publish summary's, is not the one the version's form
  gives: `latest` for `X.Y.Z`, `next` for `X.Y.Z-rc.N`.
- **If an rc went live on `latest`:** [log in](#logging-in-to-npm), move `latest` back
  to the newest stable version, deprecate the rc, and log out:

  ```sh
  npm dist-tag add @mephistopheles4/athanor@<newest stable> latest
  npm deprecate @mephistopheles4/athanor@<rc version> "<reason>"
  npm logout
  npm whoami
  ```

  `npm whoami` must fail. Then check `npm view @mephistopheles4/athanor dist-tags --json`.
  The session token is on disk from the login to the logout.
- **If a bad version goes live,** deprecate it with `npm deprecate` and release
  a fixed one, or unpublish it where npm's unpublish policy allows.
- **To back this release path out:** add back the ruleset "Only admins create
  tags" (creations restricted on `~ALL`, with only the repository admin role on
  its bypass list), which stops the merge from releasing at once. Then revert
  the pull request that brought ADR 0045.
- **To stop releases altogether,** delete `release-please.yml` and
  `release.yml`, and revoke the trusted publisher with `npm trust revoke`.

## Testing an unreleased build locally

On the owner's machine, `athanor` resolves to a global `npm link` of a
checkout, which shadows the mise pin until it is unlinked. To test an
unreleased build, point that link's checkout at the ref you want:

```sh
git checkout <ref>
npm ci --ignore-scripts
node scripts/build.mjs
```

Run these in the linked checkout. If the link was ever removed, `npm link`
makes the checkout the machine's `athanor` again. To go back to the release
the mise pin names:

```sh
npm unlink -g @mephistopheles4/athanor
```

To see which one answers, run `npm ls -g @mephistopheles4/athanor` (a link
shows `->` and the checkout's path) or `Get-Command athanor`.
`athanor --version` alone can't tell, because a checkout and a release can
print the same number. Cautions:

- The link is `athanor` for every repo and every agent session on the
  machine. Use a checkout no session works in, and switch only when no athanor
  run is in flight.
- `<ref>` is `main`, an rc tag or your own branch. Never an unmerged pull
  request: the build runs that ref's scripts and compiler as you.
- Never build, or run `scripts/toc.mjs`, while logged in to npm (the session
  token is on disk until you log out).
- A repo opts in to a release candidate by pinning the exact rc in mise (see
  the README). The link overrides the pin on this machine; a repo's other
  clones and CI still use the pin.

## Upkeep

- Check `npm trust list @mephistopheles4/athanor` from time to time.
- From time to time, review the authorized OAuth apps, authorized GitHub
  Apps, installed GitHub Apps and personal access tokens that have access to
  the repo, and revoke any that is no longer used. Each acts as your account
  (accepted class "The release and CI supply chain").
- After any rename or transfer of the repo or the account, revoke the trusted
  publisher and add it again, [logged in](#logging-in-to-npm), when a version
  is ready to release: npm expires a new one that no publish uses within 2
  days, and the first publish binds it to the repository's fixed ids. Check the
  flags against `npm help trust`. Before deleting the repo, revoke it.

  ```sh
  npm trust github @mephistopheles4/athanor --repo mephistopheles4/athanor --file release.yml --env npm --allow-stage-publish
  npm trust list @mephistopheles4/athanor
  ```
- A change to `node-version` also updates the npm version step 4 names. The
  rule for a pull request that moves an action SHA or `node-version` is in
  AGENTS.md, "Releases".

## What to know

- **The build is explicit.** The repo's `.npmrc` turns lifecycle scripts off
  (ADR 0018), so `npm pack` does not run `prepack`: without
  `node scripts/build.mjs` first, the pack holds a stale or missing `dist/`.
- **No npm token stays on the machine.** Never write a token into the repo's
  `.npmrc`. From `npm login` to `npm logout`, the session token is in your user
  npm configuration file, which is not encrypted: it relies on your disk
  encryption, and any program running as you can read it. npm's two-factor
  check on every write is what keeps the token alone from approving (accepted
  class "The release and CI supply chain" in the threat model).
- **The compiler runs as you in step 4.** A hijacked compiler can shape the
  published code, and neither the install-scripts setting nor CI's comparison
  with a rebuild sees it (same class).
- **Provenance shows where a version was built, not that its code is safe.**
  It names the repo, the commit, the workflow and the run.
- **Staging writes a permanent public record.** The provenance of a staged
  tarball, its digest, commit and run, goes into Sigstore's public
  transparency log when it is staged, and stays there even for a version you
  later reject.
- **Who the record names.** A version approved from staging names "GitHub
  Actions" as its npm user, with GitHub's no-reply address, not yours. The version's maintainer
  list still names your npm account and its email address, in public.
- **A GitHub release makes a permanent, public Zenodo record** at the merge,
  naming the authors and ORCID iDs in `CITATION.cff` at that tag, before the
  version is on npm. The record can't be deleted, and stays even if you never
  approve the version on npm. The archive holds every file at the tag, so a
  secret ever committed and still there stays in a record no history rewrite
  can reach: rotate it, and remove it from the tree, before you merge a
  release.
- **Who can make a tag or a release.** Anyone who can write to the repo, your
  agent apps included, can make a tag and a GitHub release, and Zenodo archives
  it. Nothing in the repo's settings limits that (ADR 0045). A tag alone puts
  nothing on npm: `release` runs the workflow file at the tagged commit, so its
  own guards are mistake guards. The `npm` environment's approval gates only a
  job that names the environment, and an edited file can leave it out. npm's
  binding to `release.yml` and `npm`, stage-only publishing and your npm
  two-factor approval are what hold then (ADR 0035). So a Sigstore signature
  that names `release.yml` on a `v*` tag is no proof of a release.
- **A merged release pull request can release again.** Anyone who can edit pull
  requests and labels can set an old one's label back to `autorelease: pending`
  and change its title and description. The next `release-please` run then makes
  that version's tag, GitHub release and Zenodo record, at the old merge commit.
  `check` refuses it, since the tag doesn't match `package.json` there. Treat it
  as an incident ("If something fails").
