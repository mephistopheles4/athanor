# 0050. What a copy of outputs keeps, counts and refuses

Date: 2026-12-27 · Status: accepted, on the owner's merge · Amends: 0023 · Source: ATH-51, from the gaps ATH-49 found; picks by the lead session and the session that wrote this

Two sessions each wrote the copy-out module again from the specs alone
(ATH-49). Where the two differed from each other, or from the module they
replaced, the specs were silent or said two things. This record settles those
points.

**What lands**

- **An output lands under its whole declared path.** `a/x` lands as `a/x` in
  the new folder. An entry outside the output Docker was asked for ends the
  copy.
- **A hard link is copied as a file.** Docker sends a file's second name as a
  link to the first. athanor writes that name as a file with the same content
  when the first name landed from the same output. Otherwise the entry is
  skipped, counted in `skipped` and named in a line.
- **Symbolic links, devices and FIFOs are skipped and counted.** Nothing is
  made with their names, so the name rules don't apply to them.
- **File modes and times are not kept.**

**What counts**

- **An entry** is each file, each folder and each skipped entry, once. The
  folders athanor makes on the way to a file count; the `--output` folder and
  the tar's header records don't.
- **The size** is the content of the files written, once each, a hard link's
  copy included. A file that declares more than is left ends the copy before
  any of it is written.
- **The time** runs from the start of the copy. At the limit, or on an
  interrupt, athanor stops Docker's program and ends the copy without waiting
  for the program to end.

**When it fails**

- **A write that fails or stops partway** ends the copy as a refusal does:
  outcome `error`, exit 125, the test's own exit in `testExitCode`, and
  everything the copy made removed.
- **A removal that fails** is tried again a few times, since a scanner can hold
  a file for a moment. If something still stays, a line names the folder to
  remove by hand.
- **An output is missing** only when Docker says the path is not in the
  container and has sent nothing for it. The copy goes on, and a line names
  the output. Any other `docker cp` failure ends the copy.

**Names**

- **Device names** are `CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, and
  `COM` or `LPT` with a digit or a superscript 1, 2 or 3, in any case, alone
  or before an extension, with or without spaces between.
- **Two names differ only in case** when they match after each letter is folded
  to one letter. `ß` and `ss` are different names.
- **A name that is not UTF-8** is refused, never changed.
- **`outputs` may be empty**, and may hold `A/x` beside `a/y`. The copy refuses
  the pair only if both land.
- **`--output` is refused** when `.git` is a part of its full path as typed, or
  of its parent's real path.

**The tar.** athanor reads `x` headers (`path`, `linkpath`, `size`) and the GNU
long name and long link headers (`L` and `K`), each up to 1 MiB. A size too
large for the header's octal field must come in an `x` header. The stream ends
with two blocks of zeros and nothing but zeros after them.

**What it costs.** Reading hard links takes a few more lines than skipping
them, and saves a report from losing a file. Header records count toward no
limit but the time.

**The version numbers.** `maxOutputMegabytes` used to measure the whole
stream, and `outputs.skipped` used to count every hard link. AGENTS.md says a
change in what a field or a key means bumps `schema` and the package's major
version. Neither is bumped: merging this record approves the exception, as in
ADR 0038.
