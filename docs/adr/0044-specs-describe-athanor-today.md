# 0044. Specs describe athanor today

Date: 2026-12-10 · Status: accepted, on the owner's merge · Source: ATH-29, from the shape the owner agreed for grimoire's specs and the owner's correction for athanor, both relayed by a lead session

**The need.** A numbered spec described one change. Three were in the tree, all
built and all still marked "proposed", with no status words defined. The claims
of every earlier change lived only in their pull requests and older issues, so
the current behaviour had to be pieced together from test titles and history.

**Decision.** `docs/spec/` holds one philosophy, one set of design patterns
and one module map for all of athanor, in the present tense, and the claims in
a few files by area. [The spec index](../spec/README.md) lists them and gives
the writing rules. athanor is one small tool, so it is described once; only the
claims, which are many, are split.

- **No status words.** The specs describe what athanor does today. When a
  spec and the code disagree, the code wins, and the change at hand fixes the
  spec or files the gap on Linear.
- **Claims keep their ids.** A claim keeps the id its tests are titled by. A
  new claim takes its area's own group, so no search of history is needed to
  pick one.
- **Decisions are ADRs; unbuilt work is on Linear.** The specs link the ADR
  behind a pattern or a limit, and hold nothing that is not built.
- **One check, one way.** A fast-tier test fails when a claim links no test
  titled by its id and says no other way it is checked, and when a spec
  document is missing. It does not ask that every test id have a claim, or that a code
  change edit a spec.

**What it costs.** Going back to an earlier design means reading git history
and ADRs. The three numbered specs were removed once folded in; the index names
the last commit that holds them. The spec index check that backed the-pact's
claim on numbered specs (C8 of issue 581 there) is replaced by the spec check.

**Alternatives.** Keeping numbered specs with status words would leave readers
assembling today's behaviour from amendments. A check that every test id has a
claim, or that a code change touches a spec, would invite text written only to
pass it.
