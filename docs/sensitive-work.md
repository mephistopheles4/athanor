<!-- toc -->

- [The sensitive-work list](#the-sensitive-work-list)

<!-- /toc -->

## The sensitive-work list

- **Authentication and authorization.** athanor has no accounts or logins.
  The slot locks are open to any local program (accepted class "A compromised
  machine or sandbox", for a local program under any account; and accepted
  class "The Windows slot pipe on the network", for the pipe's reach from the
  network). On
  macOS each lock is a loopback port (ADR 0037), open to any local program in
  the same way, and readable by a Mac engine's test runs, `serve` containers and image
  builds (accepted class "The macOS lock ports and containers"). athanor
  sets no mode on the state folder: on Linux and macOS it takes the owner's
  umask, which can let other accounts read it, and the owner makes it private
  (README); on Windows, the home folder's own access rules apply. The
  `--output` folder takes its mode from the owner's umask on Linux and macOS,
  and on Windows inherits its parent's rules (accepted class "What athanor records, shows and leaves behind"). It relies on whatever access control the configured Docker engine has. Docker Desktop's
  local engine is the owner's; when the machine configuration allows a remote
  engine, its access control is its operator's (accepted class "A shared or remote engine, and the network"). The
  release path has its own: npm's trusted-publisher binding to this repo,
  workflow and environment, the `npm` environment's required reviewer and
  tag policy, the `main` ruleset's required code
  owner review (`.github/CODEOWNERS`, ATH-37), and the owner's npm two-factor
  approval (the supply-chain bullet above; ADR 0019, ADR 0035). The GitHub release
  has a tag ruleset that keeps every tag on its commit, immutable releases, and
  the owner's review and merge of the release pull request that makes it (ADR
  0031, ADR 0045). No ruleset limits who creates a tag or a release (accepted
  class "The release and CI supply chain").
- **Secrets.** athanor stores no secret of its own. A secret in a
  tracked file, one the index holds, goes into the container with the snapshot
  (RN5), and into the build if it is
  under `context` or listed in `inputs`; both have the network
  (out of scope: a repo's own code). With an outside configuration (`--config`
  or `ATHANOR_CONFIG`), a context or path on the configuration side also sends
  the build files that no repo tracks: every file under such a context but
  `.git` entries (ADR 0039; out of scope: files on the machine are the
  machine's). With
  `--untracked`, the untracked files git doesn't ignore go into the container
  too, so a secret in one the ignore list misses goes with them; they never
  reach the build unless a configuration-side path takes them. With
  `--ignored`, the files the person names go into the container, secrets
  included; the flag adds nothing to the build (ADR 0047). With a remote
  engine or builder, those copies go to that
  machine when the machine configuration allows it (accepted class "A shared or remote engine, and the network"), and a
  remote builder can ask this machine for the
  owner's registry credentials (accepted class "A shared or remote engine, and the network"). A file added with `git add -N`
  goes where tracked files go. With a base, the commits from the merge base
  onward go into the container too, with every file they hold, deleted ones
  included, and their authors' names, emails and messages, and they go
  wherever the snapshot goes (accepted class "What athanor records, shows and leaves behind"). Copied outputs can hold whatever the tests
  wrote, such as a mutation report's copy of the source, and stay in the
  caller's folder, as plain files (accepted class "What athanor records, shows and leaves behind"); athanor never cleans them
  up. A named command's arguments show in the host's process list and the
  engine's record of the container (accepted class "What athanor records, shows and leaves behind"). The Docker client's proxy
  settings can hold a password: the test run (ADR 0046), a server (ADR 0052) and
  the build receive it (out of scope: a repo's own code), it sits in the engine's record of the
  container (accepted class "A shared or remote engine, and the network"). A Docker option's value, and an environment
  value that `--env=NAME` copies from this machine, reach the test or the server and sit in
  that record too (ADR 0051, ADR 0052; same class). Plain tcp transport is refused
  by default (ADR 0013; accepted class "A shared or remote engine, and the network" for the opt-out). Test output can hold
  secrets: athanor streams it to the caller, keeps no copy, and runs the
  container with `--log-driver none`. When the caller is an agent session, the
  output goes on to that session's model provider, as it does when tests run
  on the host. The release path holds two credentials for a short time: the
  publish job's identity token (accepted class "The release and CI supply chain"), and the owner's npm login
  around an approval, around an unpublish or deprecate, around a check
  or reject after a failed run, and around a rollback (`docs/releasing.md`, "Stop conditions and rollback"; accepted class "The release and CI supply chain"); see the supply-chain bullet above and ADR 0019. The owner's
  settings checks before a release use a third, long-lived one: the owner's gh
  login, kept in the system keyring, which can publish releases, create tags, change the tag
  rulesets and immutable releases, push branches, edit workflows and read
  the repo's private security advisories (accepted class "The release and CI supply chain"). Each of
  the owner's agent apps has a long-lived private key, kept in the owner's
  Windows Credential Manager, that mints short-lived tokens for pushing
  branches and opening PRs; sessions run those PRs on the owner's machine
  (`docs/agents/issue-tracker.md`; same class). `release-please.yml` gets a
  short-lived workflow token on each push to `main`, with `contents`,
  `pull-requests` and `issues` write, which it hands to one pinned action, and
  after a release a second one with `actions` write alone, which starts
  `release.yml`; it stores no secret (ATH-28, ATH-41; same class). The owner's
  npm session token sits in the user npm configuration from login to logout,
  unencrypted at file level. It relies on the machine's disk encryption, which
  the owner confirmed is on (2026-10-24), and on npm's two-factor check on
  every write.
- **Crypto.** SHA-256 keys the image cache and is not a security control,
  except that on a shared engine the tag is the only link between a run and
  its image (accepted class "A shared or remote engine, and the network"). Temporary names use Node's crypto random source.
  athanor encrypts nothing itself; transport to a remote engine or builder is
  ssh or verified TLS unless `allowPlainTcp` is set (ADR 0013, ADR 0021). The
  `--output` folder sits unencrypted on the host's disk, like the state folder.
  With a base, a run's pack of the base's history sits unencrypted in the state
  folder until the run has streamed it into the container (or, if it can't be
  removed then, until the run ends), and after a hard kill until the stale-run
  sweep, like the rest of it.
  Image layers, the build cache and a container's writable layer sit
  unencrypted on the engine's or builder's disk: on this machine they rely on
  its disk encryption; on a remote one, which the machine configuration must
  allow, on that machine's owner (accepted class "A shared or remote engine, and the network"). `prune` does not clear Docker's build
  cache; the README names the commands that do. Each released version's
  provenance is signed by npm through Sigstore (the supply-chain bullet above;
  ADR 0019).
- **Input validation.** Repo configuration, outside configuration, machine configuration,
  environment values, CLI arguments, command names and configured paths are
  each validated before use, and a bad value exits 125 with a plain message
  (C17, C18, C24, C31, N4). A named command's arguments are accepted only when it
  sets `args`, and are passed as literal arguments (M5, M6). An `--ignored`
  path goes to git as a literal pathspec after `--`, and is refused when it is
  missing, outside the repo, or names files git would drop (RN4); a Windows
  junction is followed (ADR 0047). The `outputs`
  entries, `--output`, every header in a copied tar and the name of every entry
  athanor writes from it are checked too (M10, M11, M13). An outside configuration's configuration-side
  paths must stay inside its folder after links, go through no `.git` entry, with
  the folder itself in none, and name a regular file, or for `context` a folder;
  files are read with no filter (ADR 0039; OC7, OC9, OC15). The engine endpoint and every builder node are
  checked for locality and plain tcp, read as Docker reads them (a value with
  no "://" is tcp; a pipe in one exact form), and pinned for the run (ADR 0013,
  ADR 0021; L1, L2, L5, L8, L10). Holder answers are shown as reported, never as checked facts.
  The archive step runs no content filter, pins its line endings, global
  attributes file and file modes, and takes no `GIT_COMMON_DIR` or `GIT_WORK_TREE`
  (ADR 0020; G2, G5, T11); the host's other git settings reach it, as they do
  the git calls that record the work (accepted class "What athanor records, shows and leaves behind").
  A base name is checked before git sees it (no leading `-` and no revision
  syntax), then resolved, with the ambiguity check pinned on, to one branch,
  remote-tracking branch or tag (a command's `base` to the last two), in a clean
  environment (no inherited `GIT_*` variable, no global or system config) with
  the repo's own config still read, its replace refs and grafts included, and
  lazy fetching off on git 2.45 and later. A
  shallow or partial clone, and a snapshot holding the reserved path, are
  refused; on git 2.32 to 2.44 the partial-clone refusal is the only guard
  against a fetch (ADR 0032; B1, B5, B7).
  The release path's untrusted inputs are the tag's name, the artifact
  `publish` takes from `check` (its `package/package.json` is read by one
  fixed block and nothing else of it is unpacked there), the staged tarball
  the owner downloads, the registry's manifest,
  which is checked once the version is live, and the
  registry's answer to the version check. They are covered by the owner's
  look before approval (`docs/releasing.md`), accepted class "The release and CI supply chain", and
  ADR 0019.
- **Data migrations.** None. The state folder holds only marks, temporary
  indexes and per-run folders (with a base, a run's pack of the base's
  history among them), which are safe to delete.
