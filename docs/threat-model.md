# Threat model

athanor is a queue for test runs, not a sandbox. It caps how many run at
once and keeps them from colliding; it does not contain the code they run.

Read the boundaries first. Place each finding on one: where something
comes in from outside, or where an act goes out. What starts and ends on
the machine (your own computer, or a sandbox run on it) is the machine's,
and no finding; what came in from outside stays outside input. Name the
control that holds the boundary against the path, with when it doesn't
hold; if one does, add nothing. Check the residual against the classes.
Bring the owner what the guide's step 5 lists, every `security?` row
included; no class covers a change that weakens a rule or control, adds a
route for outside text into a session or more reach to one that reads it,
adds text to files sessions load, or writes a secret into text sessions
read. The full guide is the pact's review procedure, The threat model
section (`~/.claude/pact/review.md`; public copy:
https://github.com/mephistopheles4/the-pact/blob/main/claude/review.md).

[`SECURITY.md`](../SECURITY.md) says how to report a hole. The sensitive-work
list is in [`sensitive-work.md`](sensitive-work.md), which keeps the old class
names: the machine and records classes are now the machine's (see Scope),
except what reaches an engine (a base's history, a command's arguments), which
is the engine class, and "the supply-chain bullet" is the Release and CI
boundary.

<!-- toc -->

- [Boundaries](#boundaries)
  - [The Docker engine and builder](#the-docker-engine-and-builder)
  - [What athanor exposes on the network](#what-athanor-exposes-on-the-network)
  - [Release and CI](#release-and-ci)
- [Scope](#scope)
- [Residual risk](#residual-risk)
- [Accepted threat classes](#accepted-threat-classes)
- [Open issues](#open-issues)

<!-- /toc -->

## Boundaries

```mermaid
flowchart LR
    subgraph Machine["Owner's machine"]
        Athanor["repo, athanor, state folder"]
    end
    subgraph Engine["Docker engine and builder"]
        Run["build and test containers"]
    end
    subgraph Net["Network"]
        Pipe["slot pipe or ports, a server's port"]
    end
    subgraph Rel["Release and CI"]
        Pub["packages, actions, tags, publish"]
    end
    Athanor -- "build context, snapshot, arguments" --> Run
    Run -- "output, copied files" --> Athanor
    Athanor -- "slot reports, server port" --> Pipe
    Run -- "whatever a build or a test sends" --> Net
    Pub -- "dev packages, actions, updates" --> Athanor
    Athanor -- "tag, staged package" --> Pub
    style Engine fill:transparent,stroke:#8c959f,stroke-dasharray: 5 5
    style Net fill:transparent,stroke:#8c959f,stroke-dasharray: 5 5
    style Rel fill:transparent,stroke:#8c959f,stroke-dasharray: 5 5
```

### The Docker engine and builder

**Crosses:** out, the build context, the snapshot (with a base, the history
from the merge base onward: deleted files, authors, emails and messages), the
build arguments, a command's arguments, the Docker options with any environment
value they copy from this machine, and the Docker client's proxy settings,
which also sit in the engine's record of the container; in, the test's output and the files `--output`
copies back. An engine only the owner uses, on this machine, is the machine's.
The boundary is an engine shared with others or on another machine, a builder
likewise, and a local address that leads elsewhere.

**Controls:**

- **athanor** refuses an engine or builder that is not local (a unix socket,
  the local pipe in its exact form, loopback tcp), a builder whose transport it
  could not read, and plain tcp, unless the machine file sets
  `allowRemoteDocker` or `allowPlainTcp`; a repo cannot set either. The machine
  file follows `ATHANOR_HOME`, which whatever sets the environment can move.
  What it checked is pinned for the run (ADR 0013, ADR 0021). It does not hold
  when an opt-in is set, when a local address (`localhost` included) is
  forwarded elsewhere, or when the pinned context or builder is edited after
  the check. Then the operator
  decides the result and the limits, can see the work, the build arguments and
  what the build leaves in image layers or cache, a builder can ask this
  machine for the owner's registry login, and a remote builder host sees the
  connection and, for an ssh node, the owner's login. On a shared engine other
  users can read runs, put their image under the run's tag and remove
  containers. With `allowPlainTcp`, anyone on the path can read and change the
  work, the output and the copied files. `serve` refuses an engine off this
  machine even with `allowRemoteDocker` (ADR 0034).
- **athanor** sends the build only the hashed set: tracked files under
  `context` and the listed `inputs`, plus `git add -N` files under `context`,
  never the repo's untracked, ignored or git files (ADR 0006). It does not hold
  for an outside configuration (`--config`, `ATHANOR_CONFIG`), whose
  configuration-side paths send any file in its folder, `.git` entries excepted
  (ADR 0039), nor for the
  run's container: the snapshot carries uncommitted work, and `--untracked`
  adds untracked files git doesn't ignore, and `--ignored` the files the person
  names, ignored ones and any secret in them included, a folder whole, and through a
  Windows junction files outside the repo. No
  configuration key or environment variable sets `--ignored`; a script or an
  agent can pass it, as it can any flag (ADR 0047).
- **athanor** gives a run's container nothing from the host but the snapshot
  and `ATHANOR_GRACE_LIMIT`: no mount, no socket, and no engine log of the
  output (ADR 0016). It does not hold when Docker options add more: the repo's
  or the machine's `dockerOptions`, or `--docker-option` (ADR 0051). Nor does it hold on an engine whose operator decides what
  is enforced, nor for the Docker client's own proxy settings: the client adds
  them to a run's container, where they also sit in the engine's record, and
  the build gets them as build arguments. `serve` sets the ten proxy names
  empty, which does not hold for a name a later Docker client adds before the
  list is updated. The network is no control: a run and an image build both
  have it (ADR 0046), so what the snapshot and a base's history hold can leave
  that way, by the repo's own code (see Scope).
- **athanor** checks what `--output` copies back: names as text for all it
  makes, regular files and folders only, exclusive creates, caps on file content,
  count and time, and cleanup on error (ADR 0023). A hard link becomes a file
  only from a file the same output already gave. The tar's header records count
  toward the time alone (ADR 0050). It never checks content: a copied file carries no
  Mark-of-the-Web, and opening or previewing it does what it holds. Windows may
  act on a `desktop.ini` or a link file when it shows the folder, and git run
  in a copied folder laid out as a bare repository may treat it as one. A
  remote operator chooses what the copy holds. The README advises
  `safe.bareRepository=explicit`.

**Residual:** the class "A shared or remote engine, and the network". It rests
on AGENTS.md's rules for the run container (ADR 0016), and on the README's
advice not to share an engine with people you don't trust.

### What athanor exposes on the network

**Crosses:** out, a slot holder's report (pid, start time, repo folder name,
limit, a random run id, and a server's name and host port) on the Windows slot pipe and on
macOS's loopback lock ports, a server's published port, and a run's port when a
Docker option publishes one.

**Controls:**

- **Windows** signs a user in before the pipe. It does not hold: the pipe does
  not refuse remote clients.
- **athanor** publishes a server's port on 127.0.0.1 only, and if Docker
  reports another address it removes the container and exits 125 (ADR 0034). It
  does not hold on a Linux engine before 28.0, where hosts on the same segment
  can reach a loopback port, and athanor does not check the version; nor
  against another container on Docker's default bridge network, a test run's
  included, which can reach the port at the container's own address.
- **athanor** passes a run's `--publish`, `--publish-all` or `--network=host` on
  as given, and holds nothing there: with no address in it, Docker opens the
  port to the local network (ADR 0051).
- **athanor** listens for a macOS lock on 127.0.0.1 only (ADR 0037). It does
  not hold against a Mac engine's containers on a bridge network, which can
  reach the host's loopback (Docker Desktop and OrbStack by
  `host.docker.internal`, Colima likely by its host gateway): a test run, a
  `serve` container and an image build can read the holders' reports. They can
  neither hold nor block a lock.

**Residual:** the classes "The Windows slot pipe on the network", "The macOS
lock ports and containers" and "A server's or a run's port on the network". They rest on
the README's advice for each.

### Release and CI

**Crosses:** in, dev packages, actions, the update bot's pull requests and the
agent apps' pull requests, which sessions check out on the owner's machine; out,
the tag, the staged package, the published version and the GitHub release.

**Controls:**

- **GitHub** (read from GitHub when this page was written): rulesets on `main` (a pull request with the code
  owner's review, the owner for every path in `.github/CODEOWNERS` (ATH-37); the required
  check `ci`, no deletion, no non-fast-forward) and on tag updates and deletions
  (blocked), with none on creating a tag, because release-please's token makes
  each release's (ADR 0045); immutable releases; secret
  scanning with push protection; Dependabot security updates; CodeQL default
  setup; and the `npm` environment's required reviewer, which gates the
  identity token of a job that names the environment, and of no other. One default is loosened for release-please (ATH-28): "Allow
  GitHub Actions to create and approve pull requests". With it, any workflow
  token with `pull-requests` write can open pull requests and approve them,
  so a rule that required any approval would not hold against one. `main`'s
  ruleset requires the code owner's, which such a token cannot give. A change to
  `.github/CODEOWNERS` is itself a pull request that needs the owner's review.
  The review does not hold for commits pushed after the owner approves: the
  ruleset keeps an approval through later pushes, so the owner's read must be
  of the head that merges. On the release pull request, such a push reaches a
  permanent release once any writer merges it, so the owner approves and merges
  the head they read in one go (`docs/releasing.md` step 1). The rulesets do not hold against an admin who changes one;
  secret scanning matches credentials, not code, and CodeQL finds only what its
  queries know. The reviewer holds only as far as npm enforces the environment
  the trusted publisher names (unconfirmed).
- **Repo files:** Dependabot waits 7 days before it proposes an update, security
  updates excepted; a bot pull request's passing check is not evidence of
  safety, and the owner's merge is the control. Actions are pinned by full SHA
  and zizmor checks each pin; install scripts are off; the lockfile pins hashes
  and `npm audit signatures` checks registry signatures; CI holds no secrets,
  and every workflow but one has a read-only token. The one with a write token: `release-please.yml`
  runs one pinned action on each push to `main`, with the workflow's own token
  and `contents`, `pull-requests` and `issues` write, and no secret (ATH-28).
  It keeps the release pull request open, and once the owner merges that, makes
  the tag and the GitHub release (ADR 0045). A second job, with `actions` write
  alone and no action, then starts `release.yml` on the tag. The `main` ruleset
  keeps the token from pushing to `main`, and the owner's merge of its pull
  request is the control. A hijacked copy of that action could still write other
  branches, labels and issues; make a tag and a GitHub release on any commit,
  which Zenodo would archive; start `release.yml` on any tag, since its outputs
  drive the second job; and rename an open pull request or edit a merged one's body.
  GitHub starts no workflow run for what that token does, so `pr-title` does
  not run again on such an edit. release-please takes a release's
  version from its pull request's title and the notes from its description, which
  anyone who can write to the repo can edit. It finds the pull request by its label
  alone, so that window has no end: a merged one, set back to `autorelease: pending`
  with a new title and description, releases again on the next run, at its old
  merge commit. That makes a tag, a GitHub release and a Zenodo record;
  `check` refuses to stage it, since the tag does not match `package.json`. Anyone who can edit a merged pull request's
  body, its author included, can add an override block that release-please
  reads in place of the title, to set the next version and its changelog
  lines. The owner's read of the release pull request, which checks its
  version and each changelog line against the titles merged since the last
  release (`docs/releasing.md` step 1), holds the override block and an edit made before
  the merge, and nothing holds the rest. `pr-title.yml` checks that each pull request title is a
  Conventional Commit, with a read-only token. It guards against mistakes, not
  against a pull request that edits the check. None of these sees a hijacked compiler, which every build
  uses, and a pin names a commit, not that it is safe. The workflow check and
  the release guards (the owner or release-please's start as actor, the tagged
  commit being `main`'s head or an ancestor of it, CI green, the tag matching the
  version) catch honest mistakes only, and a tag
  run uses the workflow file at its commit (ADR 0035). The workflow check
  refuses any Actions cache; one would open cache poisoning from a push to
  `main`.
- **npm** binds the trusted publisher to `release.yml` and the `npm`
  environment, stages only,
  and makes a version live only on the owner's two-factor approval (ADR 0019).
  The package's publishing access requires two-factor and disallows tokens
  (`docs/releasing.md`, the settings); it does not hold if that setting is loosened,
  and nothing in the repo shows it. The staging does not hold when an action in `publish` asks for the identity token and
  stages another file or version or gets a Sigstore signature in this
  workflow's name for some other file, or when `check` changes a packed file;
  the owner's look catches the staged ones. The published manifest is first seen after the
  version is live, so a bad one is unpublished while npm's policy allows, else
  deprecated.
- **Repo files, package.json:** no runtime dependencies (ADR 0001), so the
  compiler is the one dev package that runs: `typescript` and the native binary
  for the platform, which `typescript` starts from its own
  `@typescript/typescript-*` package. It holds nothing against that
  compiler.

**Residual:** the class "The release and CI supply chain". It rests on the
owner's rules in `docs/releasing.md`: comparing every staged file with a local
pack before the approval on npm, and reading the release pull request before the
merge (ADR 0045). A
merged hijacked compiler runs as the owner and can read what the owner's
account can, the `gh` login's reach (private security advisories included) and,
from `npm login` to `npm logout`, the unencrypted npm session token (a rebuild
uses the same compiler). Any tag already pushed can still be released. An
action in `publish` could stage the owner's reviewed release candidate under
`latest` if `npm stage view` shows no dist-tag. No repository setting limits who
makes a `v*` tag or publishes a GitHub release, which Zenodo then archives for
good. Any writer's `v*` tag starts the `release.yml` at its own commit, edited
or not. A run that asks for the `npm` environment is refused by the owner's look
before approving it (`docs/releasing.md` step 3), which reads the run's full
commit, since any workflow in the repo can start one as `github-actions[bot]`. An
edited file can leave the environment out: that run gets an identity token with
no approval, and a Sigstore signature in this workflow's name on a `v*` tag for
any file, so such a signature is no proof of a release. Only npm's check of the
environment's name (unconfirmed) keeps it from staging, and the owner's
two-factor approval from going live. A tag made ahead of
a release, on another commit, would take that release. A deprecated
version still installs. The class rests on only the owner, the owner's agent
apps, the update bot and `release-please.yml`'s workflow token being able to
write to the repo (collaborators and
deploy keys read from GitHub when this page was written; installed apps and
their permissions not read).
Sessions check out the agent apps' PRs on the owner's machine before any merge
(`docs/agents/issue-tracker.md`), so any session that can push as an app, and
anyone holding an app's key, can run code there that reads what a merged
hijacked compiler can, and the apps' keys. Whoever
controls the owner's GitHub account or can push a branch can stage a version;
against whoever holds the account, only stage-only publishing and npm
two-factor approval hold.

## Scope

**In scope:** the boundaries above: a shared or remote engine or builder, what
athanor exposes on the network, and release and CI.

**Engines:** the boundaries hold the same on Docker Desktop (Windows and
macOS), Docker Engine on Linux, rootful or rootless, Colima and OrbStack. What
differs is where the engine runs, and that is the machine's: Docker Desktop,
Colima and OrbStack run it in a VM on the machine, and Docker Engine on Linux
runs it on the machine itself, so a container that escapes lands in the VM or
on the host. A rootless engine maps the container's root and its six
capabilities to the owner's own user. Who can reach the engine's socket is the
socket's access rules, and an engine others can reach is the shared engine
above. Podman's Docker API, and any engine not named here, is not tested and
not modelled.

**Out of scope:**

- **The machine.** Every program, process, account, file and memory made there
  is the machine's, held by its own controls (antivirus, account isolation, disk
  encryption). That covers other local programs and accounts (they can take
  slot names, fake `status`, or swap a file a run reads), the git settings and
  `GIT_*` variables the snapshot's git calls take (ADR 0042), the records athanor
  leaves behind (the state folder with its run files, which hold a live run's
  worktree path, branch, owner label and arguments (ADR 0043), `--output`
  folders and their parents' access rules, leftover containers and their labels, a clean filter's writes in the repo's git folder,
  and paths in messages), and machine load: CPU, the engine's process table, a
  server's missing time limit (ADR 0033). Anything on the machine or processed
  by it is out of scope, unless it came in from outside or touches the
  sensitive-work list (a change to an access rule or credential that list names
  is still a finding); what athanor sends to an engine is the Engine boundary's.
- **A repo's own code.** athanor is a queue that keeps parallel runs from
  colliding, not a sandbox for a repo you don't trust (ADR 0033). The build and
  the test run both have the network and the Docker client's proxy settings
  (ADR 0046). A test that forgets to fake a service can reach the real one, as
  it can on the host. A test can also reach this machine, its local network and
  other containers on Docker's default bridge. A hijacked package can send
  out what the container holds: in a build, the files the build gets; in a test,
  the whole snapshot; in both, a proxy password. A build step can
  leave that password in the image or the build cache (which `prune` does not
  clear), and a `FROM` line can pull
  the owner's private images with their registry login. The test runs as the
  image's user with six capabilities. A repo's `dockerOptions` can give it more:
  a folder of the machine, a value from your environment, or every privilege
  (ADR 0051). A copied report lands as written, and
  git's error text, printed as written, can carry terminal escape codes. On
  Windows, and on any system when PATH holds a relative entry such as `.`, a
  program file in the repo or the working folder can be started in place of git
  or docker, on the host (ADR 0038).
- **Third parties relied on:** Docker and the engine named under Engines,
  with its VM where it has one, git, Node,
  npm, GitHub, the operating system, and the agent harness and its model
  provider: what athanor prints goes to its caller and, for an agent session,
  on to that provider. The root of trust is the owner's account, the owner's
  agent apps and every session that can push as them, and npm two-factor
  approval.

athanor's own guards hold no boundary above, and only the owner's spec loosens
one (ADR 0038). Among those that stay: no shell (ADR 0002); the archive step's
`-filter` on every path and its pinned line endings, file modes and global
attributes file (ADR 0020); the repo's own configuration
and its paths kept in the repo (tests C17, J6), and an outside configuration's
paths kept in the repo or its own folder (ADR 0039); holder answers shown, not
trusted (ADR 0004); a named base's git calls kept from the host's git settings,
and the stale-run sweep (ADR 0032); serve's container guards (ADR 0034); and the
run container's capability flags, `no-new-privileges` and limits (ADR 0016,
ADR 0009), as defaults that Docker options win over (ADR 0051). The agent
test hook (`.claude/settings.json`, ADR 0024) is a nudge, not a control: it
fails open and reads only a command's plain forms.

## Residual risk

```mermaid
quadrantChart
  title Residual risk by class
  x-axis Unlikely --> Likely
  y-axis Minor --> Severe
  quadrant-1 Act now
  quadrant-2 Guard closely
  quadrant-3 Accept
  quadrant-4 Watch
  Windows slot pipe on the network: [0.15, 0.20]
  macOS lock ports and containers: [0.25, 0.15]
  A server's or a run's port on the network: [0.20, 0.20]
  Shared or remote engine: [0.15, 0.82]
  Release and CI supply chain: [0.25, 0.92]
```

Positions are judgement, after the controls.

## Accepted threat classes

- **The Windows slot pipe on the network.** On Windows an authenticated user
  elsewhere on the network can possibly read what slot holders report; a fix
  needs a native package, which "no dependencies" rules out, and the details are
  small.
- **The macOS lock ports and containers.** On macOS a test run, a `serve`
  container or an image build can read what lock holders report; a socket file would shut them
  out but carries a cleanup race, and the details are small.
- **A server's or a run's port on the network.** On a Linux engine before 28.0, hosts on
  the same segment can reach a server's loopback port, and any other container
  on Docker's default bridge network can, a test run's included; the server is the repo's own dev
  server. A port a run's Docker options publish with no address is open to the
  local network while the test runs; whoever sets the option chooses that.
- **A shared or remote engine, and the network.** A shared, remote or forwarded
  engine or builder, or plain tcp, receives your work, any ignored files you name, history, arguments,
  Docker options and any environment value they copy, and Docker client's proxy settings, can ask for your registry login and decides the result and what comes back;
  the user chooses whom to trust.
- **The release and CI supply chain.** A hijacked dev package, action, account
  or agent app can shape, sign, read or act as what the owner's account can; nothing goes
  live on npm without the owner's look and two-factor approval; it has no
  README line.

## Open issues

None. Issue 42 (ATH-2), the snapshot's git calls running the host's content
filters and `GIT_*` variables, is settled as the machine's (ADR 0042).
