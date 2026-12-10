# Specs

The specs describe what athanor does today and the intent behind it. The code
wins when a spec disagrees with it. See the
[decision](../adr/0044-specs-describe-athanor-today.md).

## Documents

- [Philosophy](01-philosophy.md) — who athanor serves, its purpose, and the
  limits and trade-offs the owner relies on.
- [Design patterns](02-design-patterns.md) — the patterns athanor repeats,
  where, and why.
- [Modules](03-modules.md) — what each module owns and what crosses each
  boundary.
- Claims, by area: [running a test, the snapshot and serve](04-claims-run.md),
  [configuration](04-claims-configuration.md), [the machine](04-claims-machine.md),
  and [checks and release](04-claims-checks-and-release.md).

## Writing the documents

All four kinds are written in the present tense, once for all of athanor.

1. `01-philosophy.md` records who athanor serves, its purpose, its driver,
   and the limits and trade-offs the owner relies on.
2. `02-design-patterns.md` explains the patterns athanor repeats, where it
   uses them, and why. Link to the ADR that chose a pattern where one exists.
3. `03-modules.md` maps what each module owns and what crosses each boundary.
   Link to the threat model's section on a boundary.
4. `04-claims-<area>.md` records behaviours people rely on, one file per area.
   A claim starts a line with its id in bold, such as `**C1.**`, and links
   each test file whose test is titled by that id. A claim no test holds says
   `Checked by hand:` or `Checked in CI:` and how instead.

A claim keeps its id for its lifetime, and a removed claim leaves a gap. The
ids from before these files keep their letters, so the tests keep their titles.
A new claim takes its area's own group, numbered from 1. These are two
letters no older id uses; the older groups, such as `C`, `MC` (macOS) or `WH`,
take no new claims:

| Claims file | New claims |
| --- | --- |
| `04-claims-run.md` | `RN<n>` |
| `04-claims-configuration.md` | `CF<n>` |
| `04-claims-machine.md` | `MA<n>` |
| `04-claims-checks-and-release.md` | `CR<n>` |

The spec check (`SP1` to `SP3`) fails when one of the documents above is
missing or not listed here, when this folder holds anything else, when two
claims share an id, when a line starts like a claim but its id is not written
as above, when a claim does not link every test file titled by its id, and when
a claim links no such file and says no other way it is checked. It reads from a
claim to its tests only: a test may carry an id no claim names, and a code
change needs a spec edit only when it makes a document false.

Edit only what a change makes false. Record a lasting decision in an ADR and
link to it. Keep work that is not built yet on its Linear item, not here. Ask
the owner before adding another kind of document or another claims file.
These docs are public and follow the repo's rules for public records.

The numbered specs 0001 to 0003 were folded in and removed; the last commit
that holds them is `395eb00` (`git show 395eb00:docs/spec/<file>`). The claims
set before them live in the pull requests and older GitHub issues that set
them.
