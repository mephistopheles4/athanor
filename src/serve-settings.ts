// The server container settings (issue 35, ADR 0034): the one place that says
// what reaches a server's container, before any Docker options of the user's
// (ADR 0052). It gets the working tree read-only, one
// anonymous volume per writable folder, a bridge network, and one port
// published on 127.0.0.1. It keeps run's controls (ADR 0016): every capability
// dropped and six added back, no-new-privileges and the limits. Nothing is put
// into the boot script. A second, short-lived container (checkSettings) checks the writable
// folders in the image; src/container-settings.ts makes run's arguments.
import { posix } from 'node:path';
import type { Limits } from './run-config.js';
import { BREAKS_A_RUN, isNetwork, limitsThenOwn, networkArgs, optionName, optionNames } from './container-settings.js';

// The Docker options serve refuses, because a server or its result breaks with
// them (ADR 0052), and how each breaks it.
export const BREAKS_A_SERVER: Record<string, string> = {
  '--name': BREAKS_A_RUN['--name'] as string,
  '--detach': 'athanor reads the server\'s output, and that it started, over the attached container',
  '--attach': 'athanor could miss that the server started, and would wait for it with no end',
  '--interactive': 'a server ends when the container\'s stdin closes, so athanor keeps it open and sets this itself',
  '--tty': 'Docker refuses a terminal here, because athanor holds the container\'s stdin open as a pipe',
  '--rm': 'Docker would remove the container before athanor reads how the server ended; athanor removes it itself',
  '--restart': 'Docker would start the server again after it ended, while athanor reports the end',
  '--pid': 'athanor ends a server by ending every process the container can see, which would then include processes outside it',
};

// Docker also takes a network as name=<network>,alias=<alias>.
const networksOf = (own: string[]): string[] => own.filter(isNetwork).map((option) => {
  const value = option.slice(optionName(option).length + 1);
  return value.split(',').find((part) => part.startsWith('name='))?.slice('name='.length) ?? value;
});

// The network option that leaves the server with no port to reach, if one does.
export const portlessNetwork = (own: string[]): string | undefined => networksOf(own).find((n) => n === 'none' || n.startsWith('container:'));

// On the host's network Docker publishes nothing: the server's port is the host's.
export const onHostNetwork = (own: string[]): boolean => networksOf(own).includes('host');

// The folders in the container that the user's own options mount something on.
export function mountedFolders(own: string[]): Set<string> {
  const folders = own.flatMap((option) => {
    const value = option.slice(optionName(option).length + 1);
    // src:dst:mode, src:dst or dst, where a Windows src has a drive's colon.
    if (optionName(option) === '--volume') return value.split(':').filter((part) => part.startsWith('/')).slice(-1);
    if (optionName(option) === '--tmpfs') return value.split(':').slice(0, 1);
    if (optionName(option) === '--mount') return value.split(',').flatMap((part) => part.match(/^(?:dst|destination|target)=(.*)$/)?.[1] ?? []);
    return [];
  });
  return new Set(folders.map((f) => posix.join(f, '.')));
}

// The server's boot script, fixed text joined with \n so no checkout's line
// endings can reach sh -c. The first line keeps the container's stdin on
// descriptor 3, because a non-interactive shell gives a background list
// /dev/null as its stdin. The background line ends the server when that stdin
// ends, which happens when the caller's docker process dies. The server runs
// with /dev/null as stdin and no descriptor 3. The marker line is the same text
// as run's MARKER. The kill words are `kill -TERM -1`, not `kill -s TERM -1`:
// dash (Debian and Ubuntu images) reads `-s TERM -1` as an option and refuses.
export const SERVE_BOOT = [
  'exec 3<&0',
  '( cat <&3 >/dev/null; kill -TERM -1; sleep 5; kill -KILL -1 ) &',
  'echo athanor-boot-ok >&2',
  'exec "$@" </dev/null 3<&-',
].join('\n');

export type ServerLimits = Pick<Limits, 'memory' | 'cpus' | 'processes'>;

export interface ServerRequest {
  prefix: string;
  // The server lock, which names the container.
  lock: number;
  tag: string;
  argv: string[];
  // The container port, and the host port when the caller chose one.
  port: number;
  hostPort?: number;
  // The repo root as the engine's machine spells it (the engine is on this machine), and the image's WORKDIR.
  root: string;
  workdir: string;
  // Repo-relative writable folders, in configured order.
  writable: string[];
  limits: ServerLimits;
  // The user's Docker options, which win over the defaults here.
  dockerOptions: string[];
}

export interface ServerContainer {
  name: string;
  args: string[];
  optionNames: string[];
}

export function serverContainerName(prefix: string, lock: number): string {
  return `${prefix}-server-${lock}`;
}

// The container's fixed name and the arguments after the Docker command.
export function serveSettings(r: ServerRequest): ServerContainer {
  const name = serverContainerName(r.prefix, r.lock);
  const own = r.dockerOptions;
  // Docker refuses two mounts on one folder, and one port published the same way
  // twice, so the user's takes athanor's place.
  const taken = mountedFolders(own);
  const port = r.hostPort === undefined ? `127.0.0.1::${r.port}` : `127.0.0.1:${r.hostPort}:${r.port}`;
  // The label comes after the user's options, so theirs does not replace it.
  const args = [
    'run', '-i', '--init', '--pull', 'never', '--log-driver', 'none',
    '--name', name, ...networkArgs(own),
    ...(onHostNetwork(own) || own.includes(`--publish=${port}`) ? [] : ['-p', port]),
    ...(taken.has(r.workdir) ? [] : ['--mount', `type=bind,src=${r.root},dst=${r.workdir},readonly`]),
    ...r.writable.filter((p) => !taken.has(`${r.workdir}/${p}`)).flatMap((p) => ['--mount', `type=volume,dst=${r.workdir}/${p}`]),
    '-w', r.workdir,
    ...limitsThenOwn(r.limits, own),
    '--label', `athanor.server=${r.lock}`,
    r.tag, 'sh', '-c', SERVE_BOOT, 'athanor', ...r.argv,
  ];
  return { name, args, optionNames: optionNames(own) };
}

// The short-lived container that asks the image whether each writable folder
// exists and can be written by the server's user: the image's, or the one a
// Docker option names. No mount, no network, and none of the user's other options.
export const CHECK_SCRIPT = 'for p; do { [ -d "$p" ] && [ -w "$p" ]; } || echo "$p"; done';

export function checkSettings(r: { prefix: string; hex: string; tag: string; workdir: string; writable: string[]; limits: ServerLimits; dockerOptions: string[] }): { args: string[] } {
  const name = `${r.prefix}-server-check-${r.hex}`;
  const args = [
    'run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--log-driver', 'none',
    '--name', name, '--entrypoint', 'sh',
    ...limitsThenOwn(r.limits, r.dockerOptions.filter((o) => optionName(o) === '--user')),
    r.tag, '-c', CHECK_SCRIPT, 'athanor', ...r.writable.map((p) => `${r.workdir}/${p}`),
  ];
  return { args };
}
