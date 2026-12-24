# Claims: configuration

Each claim names the tests titled by its id, or how it is checked without one. The [philosophy](01-philosophy.md), [design patterns](02-design-patterns.md) and [modules](03-modules.md) cover all of athanor.

<!-- toc -->

- [The repo configuration](#the-repo-configuration)
- [Keys and values](#keys-and-values)
- [Paths in the repo](#paths-in-the-repo)
- [Named commands and arguments](#named-commands-and-arguments)
- [Limits and ceilings](#limits-and-ceilings)
- [The machine configuration](#the-machine-configuration)
- [An outside configuration](#an-outside-configuration)
- [Configuration-side build files](#configuration-side-build-files)

<!-- /toc -->

## The repo configuration

**J1.** A run configured in `athanor.json` makes the same build and the same
`docker run`, image tag included, as the same object under the `athanor` key
in `package.json`. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J2.** The `athanor` key in `package.json` on its own still configures a run,
and its messages name `package.json`. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J3.** An `athanor.json` next to a `package.json` with no `athanor` key is
read. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J4.** A repo with both `athanor.json` and an `athanor` key in `package.json`
exits 125 before any Docker call, naming both files and saying to keep one,
even when the key is `null` or `athanor.json` does not parse. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J5.** An `athanor.json` beside a `package.json` that is not valid JSON exits
125 naming `package.json`, since athanor cannot tell whether it also has the
key; the message holds none of the file's content and no host path. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J6.** `athanor.json` gets the same checks as the key, and one that is not
valid JSON, not an object, not readable, or a link to a file outside the repo
exits 125 before any Docker call, with no file content or host path in the
message. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J8.** With no repo configuration, the run exits 125 and the message names
both forms: an `athanor.json` at the repo root, or an `athanor` key in
`package.json`. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J9.** On a real Docker engine, a repo with only `athanor.json` and no
`package.json` runs its command and passes. Test: [`docker.test.ts`](../../test/docker/docker.test.ts).

## Keys and values

**C18.** A bad configuration exits 125 before any build or run, with a message
that names the problem: no configuration, an unknown command name, a command
that is not a non-empty array of strings, no `dockerfile`, an unknown key, or a
bad `memory`, `cpus`, `timeoutMinutes` or `inputs`, as does a repo with no
commits yet. So does a bad command line,
such as an unknown subcommand or flag, a bad `--days`, two names, or nothing
after `--`; and a command given whole after `--` runs in place of the named one.
Test: [`config.test.ts`](../../test/fast/config.test.ts).

**T9.** A key only the machine may set, such as `maxRuns` or `allowPlainTcp`,
in the `athanor` key of `package.json` exits 125 as an unknown key with the
list of repo keys; a repo-only key such as `dockerfile` in the machine file
exits 125 as an unknown key with the list of machine keys. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**J7.** A machine-only key in `athanor.json` exits 125 as an unknown key,
naming `athanor.json` and listing the repo keys. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**M2.** A command in object form with a bad `argv`, `args`, `memory`, `cpus` or
`timeoutMinutes`, or an unknown key, exits 125 naming
`commands.<name>.<key>` and the file, before any Docker call, even when another
command is the one that runs; an unknown key's message lists a command's keys.
Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

**N4.** `processes` and `maxProcesses` must be whole numbers from 16 to
4194304 in every place that takes them, the repo, a command and the machine
file; anything else, `0` and `-1` among it, exits 125 before any Docker call,
and `maxProcesses` in a repo is an unknown key. Test: [`processes.test.ts`](../../test/fast/processes.test.ts).

**T8.** A message about a value over a ceiling names the file to change: the
repo configuration for a repo value, the machine file by its full path for a
machine value, and the repo configuration for a default. Test: [`config.test.ts`](../../test/fast/config.test.ts).

## Paths in the repo

**C17.** A `dockerfile`, `context` or `inputs` path that leaves the repo root,
by `..`, as an absolute path, through a link or junction, or into a sibling
folder whose name starts with the repo's, exits 125 before any Docker call.
Test: [`config.test.ts`](../../test/fast/config.test.ts).

## Named commands and arguments

**M5.** For a command with `"args": true`, every word after `--` is one
literal argument appended to its `argv`, `--json` and shell syntax included.
Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

**M6.** A command without `"args": true` refuses arguments with exit 125, and
the message gives both ways out: set `"args": true`, or give the whole command
after `--` with no name. Two names without `--` are refused the same way, or,
for a command that takes arguments, with the `--` form to use. `--` with no
name still runs a whole command. Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

**M7.** The core takes arguments with a command name, or with no name for the
`test` command under its own `args` rule, and refuses them with a command given
whole. Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

## Limits and ceilings

**M3.** Each of `memory`, `cpus` and `timeoutMinutes` takes the command's own
value, then the configuration's top level, then the machine file, then the
default, one key at a time. Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

**U2.** A repo that sets no limits takes the machine file's `memory`, `cpus`
and `timeoutMinutes`; a repo that sets its own keeps them. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**N2.** The process limit takes the command's own value, then the
configuration's top level, then the machine file, then the smaller of 1024 and
`maxProcesses`; the `--` form takes the top level. Test: [`processes.test.ts`](../../test/fast/processes.test.ts).

**C31.** A repo `memory` or `timeoutMinutes` above the machine's ceiling, its
default or one the machine file sets, exits 125 naming the key, the value and
the ceiling. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**U3.** A repo `cpus` above a `maxCpus` the machine file sets exits 125 naming
both. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**U4.** With `maxCpus` set and no `cpus` anywhere, a run gets `maxCpus` CPUs.
Test: [`config.test.ts`](../../test/fast/config.test.ts).

**U5.** With no `maxCpus`, a repo's `cpus` has no ceiling. Test: [`config.test.ts`](../../test/fast/config.test.ts).

**M4.** A command's own limit above a machine ceiling exits 125 naming
`commands.<name>.<key>`, before any Docker call, and another command in the
same configuration still runs. Test: [`commands.test.ts`](../../test/fast/commands.test.ts).

**N3.** A process limit above `maxProcesses`, from a command, the repo or the
machine file, exits 125 naming the key, the ceiling and the file to change; a
command that does not run is not checked, and a value equal to the ceiling
runs. Test: [`processes.test.ts`](../../test/fast/processes.test.ts).

## The machine configuration

**C24.** The machine file sets limits for a repo that sets none, and is read
from `ATHANOR_HOME`, which is created when missing. A file that is not valid
JSON, not an object, or has an unknown key or a bad value exits 125 naming the
file. `maxRuns` there sets the run limit, and `ATHANOR_MAX_RUNS` overrides it.
Test: [`config.test.ts`](../../test/fast/config.test.ts).

**MC5.** On macOS, a run limit or `maxServers` above 64 exits 125 naming where
it was set, `ATHANOR_MAX_RUNS` or the machine file, and `run`, `serve` and
`status` all refuse it; Linux and Windows take it. Test: [`config.test.ts`](../../test/fast/config.test.ts).

## An outside configuration

**OC1.** `run` with an outside configuration runs the named command on a repo
that has no configuration of its own, and exits with the test's code; the core
refuses a configuration path that is not absolute. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC2.** `serve` with an outside configuration starts the named server from
it, and with `--json` the `serving` line carries `config`. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC3.** On `run` and `serve`, `--config` wins over `ATHANOR_CONFIG`, an empty
variable counts as unset, a relative path in either is taken from the current
folder, and a flag value that is missing, empty or starts with `-` exits 125.
Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC4.** Every run and every server with an outside configuration prints one
source line naming `--config` or `ATHANOR_CONFIG`; when the repo has a
configuration of its own, the line and `replaced` name it, `athanor.json` first,
then a `package.json` with the key. A `package.json` that does not parse
causes no error. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC5.** The `--json` result, and serve's `serving` line, have a `config` field
only with an outside configuration; without one they hold the same keys as
before. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC10.** An outside configuration that is missing, not a file, not valid
JSON, not an object, or fails a check, such as an unknown key or command
name, exits 125, naming the path as given
and whether it came from `--config` or `ATHANOR_CONFIG`, and never the absolute
path. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC11.** An outside configuration file inside the tested repo is accepted.
Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC12.** `status` and `prune` refuse `--config` as an unknown flag; an
outside configuration adds no `docker run` option, and its path never reaches
the container; the machine's ceilings hold over its limits. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

**OC13.** The README, the glossary, the threat model and the sensitive-work
list name the outside configuration. Test: [`outside.test.ts`](../../test/fast/outside.test.ts).

## Configuration-side build files

**OC6.** In an outside configuration a string path is in the tested repo and
`{ "config": ... }` is in the configuration folder; a repo configuration
refuses the object form with exit 125, and an object of any other shape is
refused. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**OC7.** A configuration-side path that leaves the configuration folder, by
`..`, as an absolute path or through a link, exits 125, as do a link, a pipe
or any other entry that is not a file or folder inside a configuration-side
context, a missing path, a path of the wrong kind, and a Dockerfile outside its
context. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**OC8.** Each pairing of a string or object `dockerfile` and `context` gives
its build context: a configuration-side Dockerfile alone takes its folder, two
objects take the context folder, the configuration file included when it lies
there, and a configuration-side Dockerfile with a repo context goes in at
`.athanor-dockerfile`. A repo Dockerfile with a configuration-side context, and
any path already taken in the tree, exit 125. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**OC9.** A configuration-side file reaches the build as the bytes on disk,
with no git filter of the tested repo run on it and mode `100644`; the same
content gives the same image tag, and changed content a new one, on a real
engine too. Tests: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts), [`docker.test.ts`](../../test/docker/docker.test.ts).

**OC15.** A configuration-side context never puts a `.git` entry in the tree
and never reads one; a configured path through `.git`, a configuration folder
inside `.git`, or a link that leads into `.git` exits 125. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**CF1.** A configuration-side context gives the tree git makes of the same
files stored one by one with no filter at mode `100644`, whatever their names
and bytes, in sha1 and sha256 repos. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**CF2.** The number of git processes does not grow with the files in a
configuration-side context. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**CF3.** An interrupt while configuration-side files are read ends the git
process that stores them, and no further file is read: a run ends `interrupted`
and a serve `stopped`, with no build and no scratch folder left. Listing the
folder comes first, and an interrupt waits for it. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**CF4.** A configuration-side file that can't be read exits 125 before any
build, named by its path in the configuration folder and the error's code,
never by its absolute path. Test: [`outside-build.test.ts`](../../test/fast/outside-build.test.ts).

**CF5.** A configuration file that starts with a UTF-8 byte order mark is read
as if it had none: `athanor.json`, `package.json`, the machine file and an
outside configuration. Test: [`config.test.ts`](../../test/fast/config.test.ts).
