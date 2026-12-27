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
  link to the first, by the first one's name in the tar. athanor writes the
  second name as a file with the same content when the first landed from the
  same output. Otherwise the entry is skipped, counted in `skipped` and named
  in a line, with control and format characters escaped.
- **Symbolic links, devices and FIFOs are skipped and counted.**
- **The rules on names and on lying inside the output** hold for what athanor
  makes: files, folders and copied hard links. Nothing is made with a skipped
  entry's name, so it is not checked.
- **File modes and times are not kept.**

**What counts**

- **An entry** is each file, each folder and each skipped entry, once. The
  folders athanor makes on the way to a file count; the `--output` folder and
  the tar's header records don't.
- **The size** is the content of the files written, once each, a hard link's
  copy included. A file that declares more than is left ends the copy before
  any of it is written.
- **The time** runs from the start of the copy. At the limit, or on an
  interrupt, athanor kills Docker's program, closes its side of the pipes and
  ends the copy. Neither the copy nor the `athanor` command waits for the
  program to end.

**When it fails**

- **A write that fails or stops partway** ends the copy as a refusal does:
  outcome `error`, exit 125, the test's own exit in `testExitCode`, and
  everything the copy made removed.
- **A removal that fails** is tried again, since a scanner can hold a file for a
  moment: up to four passes over whatever is left, 100 ms apart. If something
  still stays, a line names the folder to remove by hand.
- **An output is missing** only when `docker cp` fails with `Could not find the
  file` or `No such container:path` in its text, in any case, and has sent
  nothing. The copy goes on, and a line names the output. Any other failure,
  `No such container: <id>` included, ends the copy.

**Names**

- **Device names** are `CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, and
  `COM` or `LPT` with a digit or a superscript 1, 2 or 3, in any case, alone
  or before an extension, with or without spaces between.
- **Two names differ only in case** when JavaScript's `toLowerCase` makes them
  the same. So `ß` and `ss` are different names, and so are `σ` and `ς`. On a
  host that takes such a pair for one file, as macOS does `ß` and `ss`, the
  second ends the copy, since every create is exclusive.
- **A name that is not UTF-8** is refused, never changed.
- **`outputs` may be empty**, and may hold `A/x` beside `a/y`. The copy refuses
  the pair only if both land. `A` beside `a/b` is refused as nested.
- **`--output` is refused** when its own name is `.git`, or a part of its
  parent's real path is.

**The tar.** athanor reads `x` headers (`path`, `linkpath`, `size`) and the GNU
long name and long link headers (`L` and `K`), each up to 1 MiB. A size too
large for the header's octal field must come in an `x` header. The stream ends
with two blocks of zeros and nothing but zeros after them. An entry whose name
is longer than 4,096 bytes, Linux's own limit on a path, ends the copy, and the
message does not quote it. Docker sends no tar these rules refuse, as far as is
known.

**What it costs.** Reading hard links takes a few more lines than skipping
them, and saves a report from losing a file. Header records count toward no
limit but the time.

**What changes for a user.** The size limit counts only the files' content,
where `maxOutputMegabytes` used to measure the whole stream. A hard-linked file
is copied, so it counts in `outputs.files` and `outputs.bytes` where it used to
count in `outputs.skipped`. Some copies that ended well before are refused now:

- one with a hard-linked file that pushes it past the size or time limit, that
  the disk has no room for, or whose name the rules or the host refuse, a name
  that differs from another only in case included;
- one holding a name that is not UTF-8, which used to land with the bad bytes
  replaced;
- one where the disk took only part of a file, which used to count as copied.

AGENTS.md says a change in what a field or a key means bumps `schema` and the
package's major version. Neither is bumped: merging this record approves the
exception, as in ADR 0038.
