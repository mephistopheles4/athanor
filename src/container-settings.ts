// The container settings: the one place that says what athanor gives the
// container (ADR 0016, ADR 0046), before any Docker options of the user's
// (ADR 0051). It gets the snapshot on stdin and
// ATHANOR_GRACE_LIMIT, and Docker's default bridge network. It gets
// no-new-privileges and the limits, no -v, --mount or --privileged, and no
// other -e. A bare `-e NAME` would copy the host's value in, so it is never
// used. It drops every Linux capability (--cap-drop ALL) and adds back six with
// --cap-add: an allow-list, so a capability a later Docker adds to its defaults
// does not reach the container. The Docker CLI adds its own configuration's
// proxy settings, as it does for any container.
import type { Limits } from './run-config.js';
import { AthanorError } from './errors.js';
import { showName } from './copy-out.js';

// The line the boot script prints on stderr just before the test command.
export const MARKER = 'athanor-boot-ok';

// The line before it that names the work folder, for copy-out (ADR 0023). The
// run strips it with the marker; a line like it after the marker is test output.
export const WORK_PREFIX = 'athanor-work ';

// The six capabilities a test keeps (ADR 0016): five that a root-run test can
// plausibly need, and KILL, which the in-container time limit needs to end a
// test that switched to another user.
export const KEPT_CAPABILITIES = ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL', 'SETUID', 'SETGID'];

// The boot script, in three parts: unpack the snapshot, commit it with git,
// then start the timer, print the work line and the marker, and run the test.
const UNPACK = [
  'set -e',
  'mkdir -p "$HOME/work"; cd "$HOME/work"',
  'tar -xm',
];
const COMMIT = [
  'if command -v git >/dev/null 2>&1; then',
  '  git init -q; git add -A',
  '  git -c user.name=athanor -c user.email=athanor@localhost commit -qm athanor',
  'fi',
];
// The timer says `kill -KILL -1`, not `kill -s KILL -1`: dash (Debian, Ubuntu)
// reads the -1 after -s KILL as an option and signals nothing; busybox and dash
// both take the first form (issue 87).
const START = [
  '( sleep "$ATHANOR_GRACE_LIMIT"; kill -KILL -1 ) &',
  `echo "${WORK_PREFIX}$(pwd)" >&2`,
  `echo ${MARKER} >&2`,
  'exec "$@"',
];

// The boot script, joined with \n so no checkout's line endings can reach sh -c.
export const BOOT = [...UNPACK, ...COMMIT, ...START].join('\n');

// With a carried base (ADR 0032), the commit part becomes this: move the
// folder athanor added out of the work tree, put the history into a fresh repo with the
// repo's object format, read the index from the snapshot's own tree, and
// commit it on top of the host's HEAD only when it differs. Any failure ends
// the boot before the marker; its exit code is not read, since a missing
// marker makes the run an error. `init` is the one line that differs by format.
const baseCommit = (init: string): string[] => [
  'fail() { echo "athanor: $1" >&2; exit 3; }',
  'command -v git >/dev/null 2>&1 || fail "the image has no git, which a run with a base needs. Add git to the image, or run without a base."',
  'b=.athanor-base',
  '[ -d "$b" ] || fail "the snapshot has no base folder that athanor made. Run again; if it repeats, check the Docker engine."',
  'rm -rf "$HOME/.athanor-base"; mv "$b" "$HOME/.athanor-base"; b="$HOME/.athanor-base"',
  init,
  'git index-pack --stdin < "$b/pack" >/dev/null',
  'if [ -s "$b/shallow" ]; then cp "$b/shallow" .git/shallow; fi',
  // Both write reflog entries; with no identity git looks up the host name
  // for an email, which waits 5 s each where no DNS server answers (ATH-10).
  'git -c user.name=athanor -c user.email=athanor@localhost update-ref --stdin < "$b/refs"',
  'git -c user.name=athanor -c user.email=athanor@localhost symbolic-ref HEAD refs/heads/athanor',
  'read -r t < "$b/tree"; git read-tree "$t"',
  'git update-index -q --refresh >/dev/null || true',
  'rm -rf "$b"',
  'git diff --cached --quiet HEAD || git -c user.name=athanor -c user.email=athanor@localhost commit -qm athanor',
];

// The base boot scripts, one per object format, fixed text with nothing put
// into it. A git older than 2.29 does not know --object-format and makes sha1.
export const BOOT_BASE_SHA1 = [...UNPACK, ...baseCommit('git init -q --object-format=sha1 2>/dev/null || git init -q'), ...START].join('\n');
export const BOOT_BASE_SHA256 = [...UNPACK, ...baseCommit('git init -q --object-format=sha256'), ...START].join('\n');

// The Docker options a run refuses, because athanor's own handling of the
// container breaks with them (ADR 0051), and how each breaks it.
export const BREAKS_A_RUN: Record<string, string> = {
  '--name': 'athanor stops, reads and removes the container by the name it gives it',
  '--detach': 'athanor sends your work and reads the test output over the attached container',
  '--interactive': 'athanor sends your work in on the container\'s stdin, and sets this itself',
  '--tty': 'a terminal can\'t carry the work athanor sends in on stdin',
  '--rm': 'Docker would remove the container before athanor reads how the test ended; athanor removes it itself',
  '--restart': 'Docker would start the test again, and a failed test could then report a pass',
  '--pid': 'athanor\'s time limit in the container ends every process it can see, which would then include processes outside it',
};

export const optionName = (option: string): string => option.split('=', 1)[0] as string;

// One place's Docker options, checked: each is one option in long form, so none
// can be read as the image. One given without the value it needs still takes
// the next argument as its value, since athanor doesn't know which need one.
// `breaks` holds the options that break `what`, a run or a server, and how.
export function checkDockerOptions(options: string[], place: string, what: 'run' | 'server', breaks: Record<string, string>): string[] {
  for (const option of options) {
    const name = optionName(option);
    if (!/^--[a-z][a-z0-9-]*$/.test(name)) {
      throw new AthanorError(`The Docker option "${showName(name)}" in ${place} is not in the long form athanor takes.`, 'Write one option in each entry, in its long form with = before any value, such as --volume=cache:/cache.');
    }
    if (Object.hasOwn(breaks, name)) {
      throw new AthanorError(`The Docker option ${name} in ${place} would break the ${what}: ${breaks[name]}.`, `Remove ${name} from ${place}, then run again.`);
    }
  }
  return options;
}

export const isNetwork = (option: string): boolean => ['--network', '--net'].includes(optionName(option));

// Every place's Docker options in one list, a later place winning over an
// earlier one. Docker keeps the last value of an option, but refuses two kinds
// of network together, so only the last place that names a network keeps its own.
export function joinDockerOptions(places: string[][]): string[] {
  const last = places.findLastIndex((options) => options.some(isNetwork));
  return places.flatMap((options, i) => (i < last ? options.filter((o) => !isNetwork(o)) : options));
}

// The names of the user's Docker options, for a message; a value can be a secret.
export const optionNames = (options: string[]): string[] => [...new Set(options.map(optionName))];

// What a message adds when a container never started its command.
export const optionHint = (names: string[]): string => (names.length > 0 ? ` One of the Docker options in use (${names.join(', ')}) may be the cause.` : '');

// The limits and controls a run's and a server's container start with, then
// the user's own Docker options, which win over them (ADR 0051).
export function limitsThenOwn(limits: Pick<Limits, 'memory' | 'cpus' | 'processes'>, own: string[]): string[] {
  const valuesOf = (option: string): string[] => own.filter((o) => o.startsWith(`${option}=`)).map((o) => o.slice(option.length + 1));
  // Docker refuses a memory above the swap value, so the swap follows it, and
  // adds back a capability that is both dropped and added, so a drop is left out here.
  const swap = valuesOf('--memory').at(-1) ?? limits.memory;
  const dropped = valuesOf('--cap-drop').map((c) => c.toUpperCase().replace(/^CAP_/, ''));
  const kept = dropped.includes('ALL') ? [] : KEPT_CAPABILITIES.filter((c) => !dropped.includes(c));
  return [
    '--memory', limits.memory, '--memory-swap', swap,
    ...(limits.cpus !== undefined ? ['--cpus', String(limits.cpus)] : []), '--pids-limit', String(limits.processes),
    '--security-opt', 'no-new-privileges',
    '--cap-drop', 'ALL', ...kept.flatMap((c) => ['--cap-add', c]),
    ...own,
  ];
}

// Docker's default network, left out when the user names one.
export const networkArgs = (own: string[]): string[] => (own.some(isNetwork) ? [] : ['--network', 'bridge']);

export interface ContainerRequest {
  // The resolved limits, and the time limit with the grace the in-container
  // timer adds to it, in seconds.
  limits: Limits;
  timeLimitSeconds: number;
  graceSeconds: number;
  // The name prefix and the slot, which name the container.
  prefix: string;
  slot: number;
  tag: string;
  command: string[];
  // The user's Docker options (ADR 0051), which win over the defaults here.
  dockerOptions: string[];
  // The repo's object format when a base is carried, which picks the base boot script.
  baseFormat?: string;
  // Who the run is, for `docker ps` and a container left behind (docs/spec/04-claims-machine.md):
  // athanor.run, athanor.owner, athanor.repo, athanor.command, athanor.started.
  // Never a path, a branch or an argument. Labels stay on the engine; nothing
  // inside the container sees them.
  labels?: RunLabels;
}

export interface RunLabels {
  run: string;
  owner?: string;
  repo: string;
  // The named command's name; none for a command given on the command line.
  command?: string;
  // The run's start, as an ISO time.
  started: string;
}

function labelArgs(l: RunLabels | undefined): string[] {
  if (l === undefined) return [];
  const pairs: [string, string | undefined][] = [['run', l.run], ['owner', l.owner], ['repo', l.repo], ['command', l.command], ['started', l.started]];
  return pairs.flatMap(([k, v]) => (v === undefined ? [] : ['--label', `athanor.${k}=${v}`]));
}

// The container's fixed name, and the arguments after the Docker command for
// `docker run` that give it that name. They come together, so the name the
// run stops the container by is always the one it started it with.
export interface Container {
  name: string;
  args: string[];
  optionNames: string[];
}

// The options, the image, the boot script and the test command.
export function containerSettings(r: ContainerRequest): Container {
  const name = `${r.prefix}-slot-${r.slot}`;
  const graceLimit = Math.ceil(r.timeLimitSeconds + r.graceSeconds);
  const own = r.dockerOptions;
  // The labels and the grace limit come after the user's options, so a value
  // given for one of them there does not replace it.
  const args = [
    'run', '-i', '--init', '--pull', 'never', '--log-driver', 'none',
    '--name', name,
    ...networkArgs(own),
    ...limitsThenOwn(r.limits, own),
    '-e', `ATHANOR_GRACE_LIMIT=${graceLimit}`,
    '--label', `athanor.slot=${r.slot}`, ...labelArgs(r.labels),
    r.tag, 'sh', '-c', bootFor(r.baseFormat), 'athanor', ...r.command,
  ];
  return { name, args, optionNames: optionNames(own) };
}

// The boot script: BOOT, or with a base the fixed script for its format, by
// an exact match.
function bootFor(format: string | undefined): string {
  if (format === undefined) return BOOT;
  if (format === 'sha1') return BOOT_BASE_SHA1;
  if (format === 'sha256') return BOOT_BASE_SHA256;
  throw new AthanorError(`This repo's git object format is "${format}", which a run with a base cannot carry.`, 'Run without a base: leave --base out and remove the command\'s "base" key.');
}
