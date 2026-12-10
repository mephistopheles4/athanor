# Configuration design patterns

<!-- toc -->

- [One table of keys](#one-table-of-keys)
- [Every value keeps its source](#every-value-keeps-its-source)
- [One pick order for limits](#one-pick-order-for-limits)
- [Everything is checked before Docker](#everything-is-checked-before-docker)
- [Paths are checked after links](#paths-are-checked-after-links)
- [Messages show names, never content](#messages-show-names-never-content)
- [The CLI finds the file, the core reads it](#the-cli-finds-the-file-the-core-reads-it)
- [A build path is a string or a `config` object](#a-build-path-is-a-string-or-a-config-object)
- [Configuration-side files are read as bytes](#configuration-side-files-are-read-as-bytes)
- [Every refusal names its way out](#every-refusal-names-its-way-out)

<!-- /toc -->

## One table of keys

`KEYS` in [`run-config.ts`](../../../src/run-config.ts) lists every
configuration key once: whether a repo may set it, whether the machine file
may, and the check on its value. The repo's keys, the machine's keys and the
order a message lists them in all come from that table. A key in the wrong
file is an unknown key there, and the message lists the keys that file takes.
A repo configuration and an outside configuration take the same keys and the
same checks. Keys are looked up in a list, so a name such as `constructor` or
`__proto__` is unknown, never found on a prototype.
[Ceilings](../../adr/0009-machine-configuration-and-ceilings.md)

## Every value keeps its source

Each picked limit carries where it came from: the repo configuration (and the
key inside it, such as `commands.mutation.memory`), the outside configuration,
the machine file, or the default. A message about a value names that place,
so the user knows which file to change. A default over a ceiling sends the
user to the repo configuration, the place where a value would go. The machine
file is named by its full path; the repo's file by its name at the repo root;
an outside configuration by the path as the user gave it and whether it came
from `--config` or `ATHANOR_CONFIG`.

## One pick order for limits

`memory`, `cpus`, `timeoutMinutes` and `processes` take the command's own
value, then the configuration's top level, then the machine file, then the
default. A server takes its own value the same way and has no time limit. The
`--` form, which runs a command given whole, takes the top level. The picked
value is then held to its ceiling. Only the command that runs is held to the
ceilings, but every command and every server gets the shape checks, whether or
not it runs. `cpus` has no default, and a set `maxCpus` is also the `cpus` of
a run that sets none. `processes` defaults to the smaller of 1024 and
`maxProcesses`, so a raised ceiling never raises it.
[Named commands](../../adr/0023-a-named-command-carries-its-own-limits-arguments-and-outputs.md) ·
[CPUs](../../adr/0017-no-cpu-limit-unless-one-is-configured.md) ·
[Processes](../../adr/0028-a-command-can-raise-its-process-limit-up-to-a-machine-ceiling.md)

## Everything is checked before Docker

A run reads the machine file, works out the run limit, finds the repo root,
reads the configuration and resolves the run configuration, all before its
first Docker call. A bad value, a path outside its folder, an unknown command
name or arguments a command doesn't take ends the run with exit 125 there,
with no image built and no slot taken. `serve` and `status` read the machine
file the same way before they reach Docker.

## Paths are checked after links

A repo path is resolved against the repo root's real path, checked to stay
inside it, then resolved again through links and checked again. A
configuration-side path gets the same two checks against the configuration
folder's real path, and must also be relative, be of its kind (a file or a
folder), and lie in no `.git` entry, the configuration folder included. Both
compare paths segment by segment, ignoring case on Windows, so a sibling folder
whose name starts with the repo's name is outside. Each returns a path relative
to its folder with forward slashes. An input keeps that path under the context
root. [Inputs](../../adr/0010-inputs-keep-their-repo-relative-path.md) ·
[Outside configuration](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## Messages show names, never content

Every quoted name from a configuration, such as a key, a command or a path, is
shown with its control and format characters escaped. A repo configuration
file that can't be read or parsed gets a message with no file content, no
system error text and no host path. A configuration-side file that can't be
read gets its error code and its path in the configuration folder, never the
absolute path. An outside configuration's messages show the path as given; its
`--json` field carries the absolute path.

## The CLI finds the file, the core reads it

`src/cli.ts` takes `--config` on `run` and `serve`, else `ATHANOR_CONFIG`,
where an empty value counts as unset, and resolves a relative path from the
current folder. It hands the core the absolute path, where it came from and
the path as given. The core refuses a relative path, reads the file, and
reports through the progress callback and the result; it prints nothing.
[Core and CLI](../../adr/0003-core-and-thin-cli.md)

## A build path is a string or a `config` object

In an outside configuration, `dockerfile`, `context` and each `inputs` entry is
a repo-relative string, or `{ "config": "<path>" }` for a path in the
configuration folder. A repo configuration refuses the object form and says
to use `--config`. A configuration-side Dockerfile with a repo context goes
into the context at `.athanor-dockerfile`; a repo Dockerfile with a
configuration-side context is refused. A path already taken in the build
context is refused, whichever side each file came from.
[Outside configuration](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## Configuration-side files are read as bytes

A configuration-side file is read once, written to the run's object folder
with no git filter, and entered in the build context's tree with mode
`100644`. A configuration-side context takes every regular file under its
folder but any `.git` entry, whether git tracks, ignores or knows nothing of
it, and refuses a link or any other kind of entry. The image tag keeps its
formula, because each of those files is in the hashed tree. The archive step
that then streams the tree belongs to the snapshot part.
[Hashed set](../../adr/0006-the-image-is-built-from-the-hashed-set.md) ·
[Archive step](../../adr/0020-the-archive-step-carries-the-tree-as-committed.md) ·
[Outside configuration](../../adr/0039-an-outside-configuration-is-a-second-source-of-build-files.md)

## Every refusal names its way out

Each check throws an `AthanorError` with a message and a required next step.
The CLI prints the message on an `athanor:` line and the next step on a
`NEXT:` line, exits 125, and with `--json` puts both in the error result.
[Refusals rule](../../../AGENTS.md#rules-for-changes)
