# 0041. No word caps on docs

Date: 2026-11-29 · Status: accepted, on the owner's merge · Amends: 0036 · Source: ATH-20, with the owner's words as a lead session recorded them there

A word cap forced security text to be trimmed. A budget was a number picked
for a file name, and a doc that passed it lost words to fit.

- **The threat model has no cap.** This replaces ADR 0036's "A cap" and the cap
  in its title. The rest of ADR 0036 stands, boundaries first included.
- **The agent-facing docs have no word budget.** This ends claim Y5, and the
  budget test goes with it, as the cap's test (X3) does.
- **Other limits stay.** ADR 0036's limit of 40 words on an accepted class's
  sentence is unchanged.
