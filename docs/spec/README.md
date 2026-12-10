# Specs

The specs describe what each part of athanor does today and the intent behind
it. The code wins when a spec disagrees with it. See the
[decision](../adr/0044-specs-describe-each-part-today.md).

## Parts

- [Run](run/01-philosophy.md) — `athanor run` once its snapshot and image
  exist: the test container, its limits, the outcome, the outputs and the
  result. See the [patterns](run/02-design-patterns.md),
  [modules](run/03-modules.md) and [claims](run/04-claims.md).
- [Snapshot](snapshot/01-philosophy.md) — how the working tree reaches the
  build and the container: the archive step, the image and its tag, and a
  named base. See the [patterns](snapshot/02-design-patterns.md),
  [modules](snapshot/03-modules.md) and [claims](snapshot/04-claims.md).
- [Configuration](configuration/01-philosophy.md) — the repo configuration,
  named commands, the machine's ceilings over them, and an outside
  configuration. See the [patterns](configuration/02-design-patterns.md),
  [modules](configuration/03-modules.md) and
  [claims](configuration/04-claims.md).
- [Serve](serve/01-philosophy.md) — `athanor serve`: a dev server in its own
  container, on 127.0.0.1. See the [patterns](serve/02-design-patterns.md),
  [modules](serve/03-modules.md) and [claims](serve/04-claims.md).
- [Machine](machine/01-philosophy.md) — what athanor keeps for the whole
  machine: run slots, the queue, run files, `status`, `prune` and the Docker
  engine checks. See the [patterns](machine/02-design-patterns.md),
  [modules](machine/03-modules.md) and [claims](machine/04-claims.md).
- [Checks and release](checks-and-release/01-philosophy.md) — how athanor
  itself is built, checked and released. See the
  [patterns](checks-and-release/02-design-patterns.md),
  [modules](checks-and-release/03-modules.md) and
  [claims](checks-and-release/04-claims.md).

## Writing a part's documents

Each part has four documents in the present tense.

1. `01-philosophy.md` records who the part serves, its purpose, its driver,
   and the limits and trade-offs the owner relies on.
2. `02-design-patterns.md` explains the patterns the part repeats, where it
   uses them, and why. Link to the ADR that chose a pattern where one exists.
3. `03-modules.md` maps what each module owns and what crosses each boundary.
   Link to the threat model's section on a boundary.
4. `04-claims.md` records behaviours people rely on. A claim starts a line
   with its id in bold, such as `**C1.**`, and links each test file whose test
   is titled by that id. A claim no test holds says `Checked by hand:` or
   `Checked in CI:` and how instead.

A claim keeps its id for its lifetime, and a removed claim leaves a gap. The
ids from before the parts keep their letters, so the tests keep their titles.
A new claim takes its part's own group, numbered from 1. These are two
letters no older id uses; the older groups, such as `C`, `MC` (macOS) or `WH`,
take no new claims:

| Part | New claims |
| --- | --- |
| Run | `RN<n>` |
| Snapshot | `SN<n>` |
| Configuration | `CF<n>` |
| Serve | `SV<n>` |
| Machine | `MA<n>` |
| Checks and release | `CR<n>` |

The spec check (`SP1` to `SP3`) fails when a part lacks one of its four
documents or its line above, when a file sits in this folder outside a part,
when two claims share an id, when a line starts like a claim but its id is
not written as above, when a claim does not link every test file titled by its
id, and when a claim links no such file and says no other way it is checked. It reads from a claim to its tests only:
a test may carry an id no claim names, and a code change needs a spec edit
only when it makes a document false.

Edit only what a change makes false. Record a lasting decision in an ADR and
link to it. Keep work that is not built yet on its Linear item, not here.
Ask the owner before adding a fifth document. If the four grow too long to
read before a change, split the part. These docs are public and follow the
repo's rules for public records.

The numbered specs 0001 to 0003 were folded into `configuration/`,
`checks-and-release/` and `machine/` and removed; the last commit that holds
them is `395eb00` (`git show 395eb00:docs/spec/<file>`). The claims set before
them live in the pull requests and older GitHub issues that set them.
