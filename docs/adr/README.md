# Decision records

One record per lasting decision. A new decision gets the next number; a
changed one gets a new record that names the one it replaces.

| ADR | Decision |
| --- | --- |
| [0001](0001-no-runtime-dependencies.md) | No runtime dependencies |
| [0002](0002-no-shell.md) | No command string, no shell |
| [0003](0003-core-and-thin-cli.md) | A core module with a thin CLI (extended by 0023) |
| [0004](0004-the-os-lock.md) | The slot lock is the OS lock (amended by 0037) |
| [0005](0005-the-container-gets-nothing-from-the-host.md) | The container gets nothing from the host (superseded by 0015) |
| [0006](0006-the-image-is-built-from-the-hashed-set.md) | The image is built from exactly the files that key its tag |
| [0007](0007-snapshots-never-write-the-repo.md) | Snapshots never write the repo (extended by 0023 and 0047; amended by 0042 and 0048) |
| [0008](0008-local-docker-only.md) | Local Docker only (superseded by 0012) |
| [0009](0009-machine-configuration-and-ceilings.md) | Machine configuration, with ceilings (superseded in part by 0017, extended by 0023) |
| [0010](0010-inputs-keep-their-repo-relative-path.md) | An inputs file keeps its repo-relative path |
| [0011](0011-the-state-folder.md) | The state folder is .athanor in home (amended by 0037, superseded in part by 0038) |
| [0012](0012-docker-as-configured.md) | Docker as configured (superseded in part by 0021) |
| [0013](0013-plain-tcp-refused-by-default.md) | A plain tcp Docker endpoint is refused by default (extended by 0021) |
| [0014](0014-typescript-compiled-to-dist.md) | TypeScript source, compiled to dist (superseded by 0018) |
| [0015](0015-empty-overrides-for-the-docker-clients-proxy-settings.md) | Empty overrides for the Docker client's proxy settings (superseded by 0016) |
| [0016](0016-the-container-keeps-six-capabilities.md) | The container keeps six capabilities (superseded in part by 0017, 0028, 0046 and 0051) |
| [0017](0017-no-cpu-limit-unless-one-is-configured.md) | No CPU limit unless one is configured |
| [0018](0018-typescript-compiled-to-dist-with-install-scripts-off.md) | TypeScript compiled to dist, with install scripts off |
| [0019](0019-releases-are-staged-by-a-trusted-publisher-and-approved-twice.md) | Releases are staged by a trusted publisher and approved twice |
| [0020](0020-the-archive-step-carries-the-tree-as-committed.md) | The archive step carries the tree as committed (amended by 0037, superseded in part by 0038) |
| [0021](0021-docker-off-this-machine-refused-by-default.md) | A Docker engine or builder off this machine is refused by default (superseded in part by 0038) |
| [0023](0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) | A named command carries its own limits, arguments and outputs (extends 0003, 0007 and 0009; superseded in part by 0038; amended by 0050) |
| [0024](0024-a-hook-holds-agent-fast-runs-to-athanor.md) | A hook holds an agent's fast runs to athanor (superseded in part by 0038 and 0053) |
| [0028](0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md) | A command can raise its process limit, up to a machine ceiling (extends 0009 and 0023) |
| [0029](0029-a-github-release-is-made-by-hand-after-the-version-is-live.md) | A GitHub release is made by hand, after the version is live (extends 0019, extended by 0031; superseded by 0045) |
| [0030](0030-oomkilled-means-some-process-was-killed-not-the-test.md) | OOMKilled means some process was killed, not the test (extends 0003, 0016 and 0023) |
| [0031](0031-every-tag-is-fixed-and-a-release-is-read-as-a-draft.md) | Every tag is fixed, and a release is read as a draft (extends 0029; amended by 0035 and 0045) |
| [0032](0032-a-named-base-rides-in-the-snapshot.md) | A named base rides in the snapshot (extends 0007, 0016, 0020 and 0023; superseded in part by 0038) |
| [0033](0033-athanor-isolates-parallel-runs-not-a-hostile-repo.md) | athanor isolates parallel test runs; it does not contain a hostile repo (extends 0016 and 0020) |
| [0034](0034-a-server-sees-the-working-tree-read-only-and-publishes-one-port-on-127.0.0.1.md) | A server sees the working tree read-only and publishes one port on 127.0.0.1 (extends 0004, 0016 and 0021; superseded in part by 0038 and 0052) |
| [0035](0035-a-tag-starts-staging.md) | A tag starts staging (amends 0019 and, in part, 0031; amended by 0045) |
| [0036](0036-the-threat-model-is-boundaries-first-and-capped-at-3000-words.md) | The threat model is boundaries first, the machine is out of scope, and it is capped at 3,000 words (amends 0033; amended in part by 0038 and 0041) |
| [0037](0037-the-macos-lock-is-a-loopback-port.md) | The macOS lock is a loopback port (amends 0004, 0011 and 0020; superseded in part by 0038) |
| [0038](0038-guards-against-the-owners-own-machine-are-cut.md) | Guards against the owner's own machine are cut (supersedes parts of 0011, 0020, 0021, 0023, 0024, 0032, 0034 and 0037; superseded in part by 0046) |
| [0039](0039-an-outside-configuration-is-a-second-source-of-build-files.md) | An outside configuration is a second source of build files (amends 0006 and 0038; extends 0010) |
| [0040](0040-two-node-lines-the-floor-and-the-newest-lts.md) | Two Node lines: the floor and the newest LTS |
| [0041](0041-no-word-caps-on-docs.md) | No word caps on docs (amends 0036) |
| [0042](0042-a-snapshots-git-calls-take-the-hosts-git-settings.md) | A snapshot's git calls take the host's git settings (amends 0007; amended by 0048) |
| [0043](0043-a-runs-details-live-in-a-run-file-and-slots-go-in-arrival-order.md) | A run's details live in a run file, and slots go in arrival order (extends 0004 and 0011; superseded in part by 0053) |
| [0044](0044-specs-describe-athanor-today.md) | Specs describe athanor today |
| [0045](0045-merging-the-release-pull-request-is-the-release.md) | Merging the release pull request is the release (amends 0031 and 0035; supersedes 0029) |
| [0046](0046-a-test-run-has-the-network.md) | A test run has the network (supersedes parts of 0016 and 0038; superseded in part by 0051) |
| [0047](0047-a-run-takes-ignored-files-by-name.md) | A run takes ignored files by name (extends 0007) |
| [0048](0048-the-snapshot-is-written-from-the-index.md) | The snapshot is written from the index (amends 0007 and 0042) |
| [0049](0049-athanor-cleans-up-old-images-and-stopped-containers-after-a-run.md) | athanor cleans up its own old images and stopped containers after a run (extends 0011) |
| [0050](0050-what-a-copy-of-outputs-keeps-counts-and-refuses.md) | What a copy of outputs keeps, counts and refuses (amends 0023) |
| [0051](0051-a-run-takes-any-docker-option-but-seven.md) | A run takes any Docker option but seven (supersedes 0016 and 0046 in part; superseded in part by 0052) |
| [0052](0052-a-server-takes-any-docker-option-but-those-that-break-it.md) | A server takes any Docker option but those that break it (supersedes 0034 and 0051 in part) |
| [0053](0053-when-athanor-cant-run-the-tests-stay-off-the-host.md) | When athanor can't run, the tests stay off the host (supersedes 0024 and 0043 in part) |
