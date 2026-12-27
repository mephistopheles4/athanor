// The container run: start the container from its arguments, pipe the
// snapshot in, apply the interrupt and the time limit, find the boot marker,
// and return the outcome. What the container gets is decided by the container
// settings, not here.
import { rmSync } from 'node:fs';
import { EXIT } from './errors.js';
import { tarStream } from './git.js';
import type { Scratch } from './git.js';
import { readExit, removeContainer } from './docker.js';
import type { DockerCommand } from './docker.js';
import { start, feed } from './proc.js';
import { MARKER, WORK_PREFIX } from './container-settings.js';
import type { Container } from './container-settings.js';

// busy: the run gave up waiting for a slot, and nothing ran (docs/spec/04-claims-machine.md).
export type Outcome = 'pass' | 'fail' | 'timeout' | 'memory' | 'interrupted' | 'error' | 'busy';

// Where the test command's output goes, such as process.stdout.
export interface Sink {
  write(chunk: Buffer | string): unknown;
}

export interface ContainerRun {
  docker: DockerCommand;
  root: string;
  scratch: Scratch;
  snapshotId: string;
  // A carried base's four files, which ride after the snapshot's tree (ADR 0032).
  added?: string[];
  // The container's name and the arguments that start it, from the container settings.
  container: Container;
  timeLimitSeconds: number;
  // The run's environment with the checked Docker context and builder pinned.
  env?: NodeJS.ProcessEnv;
  stdout: Sink | null;
  stderr: Sink | null;
  signal?: AbortSignal;
}

export interface Ran {
  ranMs: number;
  outcome: Outcome;
  exitCode: number;
  message?: string;
  // With message on an error: what to do instead.
  next?: string;
  // Set when Docker reports that the memory limit killed a process: the
  // container's own exit. Not 137 means the test exited on its own after
  // another process was killed (ADR 0030).
  containerExitCode?: number;
}

// What a container run hands back: the outcome, the work lines the boot script
// printed, and the stopped container's ID. The container is still there; the
// core removes it, by ID when it copies from it (ADR 0023).
export interface Handed {
  ran: Ran;
  workLines: string[];
  id?: string;
}

// Strips the boot marker, and every work line before it, from the container's
// stderr. It notes that the marker came and keeps the work lines' text.
export function markerFilter(write: (chunk: Buffer | string) => void) {
  let seen = false;
  const workLines: string[] = [];
  let pending = '';
  return {
    get seen() { return seen; },
    workLines,
    push(chunk: Buffer): void {
      if (seen) { write(chunk); return; }
      pending += chunk.toString('utf8');
      let i;
      while (!seen && (i = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, i + 1);
        pending = pending.slice(i + 1);
        const text = line.replace(/\r?\n$/, '');
        if (text === MARKER) seen = true;
        else if (text.startsWith(WORK_PREFIX)) workLines.push(text.slice(WORK_PREFIX.length));
        else write(line);
      }
      if (seen && pending) { write(pending); pending = ''; }
    },
    flush(): void { if (pending) write(pending); pending = ''; },
  };
}

export async function runContainer(o: ContainerRun): Promise<Handed> {
  const write = (stream: Sink | null) => (c: Buffer | string) => { stream?.write(c); };
  const filter = markerFilter(write(o.stderr));
  const started = Date.now();
  const archive = tarStream(o.root, o.scratch, o.snapshotId, 'snapshot', o.added);
  const { name, args, optionNames } = o.container;
  const container = start([...o.docker, ...args], {
    env: o.env, stdin: 'pipe', capture: false, onStdout: write(o.stdout), onStderr: (c) => filter.push(c),
  });
  feed(archive, container);
  // A carried base's four files are read by the time the archive ends, so the
  // copy of the history goes then, not at the end of the run (ADR 0032). Only
  // the four files go, never the folder they sit in. One that can't be removed
  // here goes with the run's scratch folder, the test-only pack folder excepted.
  const added = o.added ?? [];
  if (added.length > 0) {
    void archive.done.then(() => {
      for (const file of added) {
        try {
          rmSync(file, { force: true, maxRetries: 3 });
        } catch {
          // Left to the scratch folder's removal.
        }
      }
    });
  }

  let timedOut = false;
  let interrupted = false;
  const stop = () => removeContainer(o.docker, name, o.env);
  const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeLimitSeconds * 1000);
  const onAbort = () => { interrupted = true; stop(); };
  if (o.signal?.aborted) onAbort();
  o.signal?.addEventListener('abort', onAbort, { once: true });

  const [a, c] = await Promise.all([archive.done, container.done]);
  clearTimeout(timer);
  o.signal?.removeEventListener('abort', onAbort);
  filter.flush();
  const ranMs = Date.now() - started;
  const state = interrupted || timedOut ? null : await readExit(o.docker, name, o.env);

  const base = { ranMs };
  const handed = (ran: Ran): Handed => ({ ran, workLines: filter.workLines, ...(state?.id !== undefined ? { id: state.id } : {}) });
  if (interrupted) return handed({ ...base, outcome: 'interrupted', exitCode: EXIT.interrupted });
  if (timedOut) return handed({ ...base, outcome: 'timeout', exitCode: EXIT.timeout });
  // A docker run that fails at once, as on an option Docker doesn't know, also
  // breaks the archive's pipe, so it is told apart first.
  const dockerFailed = !filter.seen && c.code === 125;
  const hint = !filter.seen && optionNames.length > 0 ? ` One of the Docker options in use (${optionNames.join(', ')}) may be the cause.` : '';
  if (a.code !== 0 && !dockerFailed) {
    return handed({ ...base, outcome: 'error', exitCode: EXIT.setup, message: `git archive of the snapshot failed (exit ${a.code}), so the test did not run on the whole snapshot.${hint}`, next: 'Read git\'s message above, fix what it names, then run again.' });
  }
  if (!filter.seen) {
    const [why, next] = dockerFailed
      ? ['docker run failed before the test started. Its message is above.', 'Fix what docker run\'s message names, then run again.']
      : [`the container did not print athanor's start marker. Either the snapshot could not be unpacked, or the image breaks athanor's image contract: it needs sh and tar, and an ENTRYPOINT must run the arguments it is given.${o.added?.length ? ' A run with a base also needs git in the image, 2.29 or later for a sha256 repo.' : ''}`,
        `Fix the image: give it sh and tar${o.added?.length ? ', and git' : ''}, and an ENTRYPOINT that runs the arguments it is given (or none). Then run again.`];
    return handed({ ...base, outcome: 'error', exitCode: EXIT.setup, message: `The test never started: ${why}${hint}`, next });
  }
  if (!state) {
    return handed({ ...base, outcome: 'error', exitCode: EXIT.setup, message: 'athanor could not read how the container ended (docker inspect failed).', next: 'Check that Docker is still running, then run again.' });
  }
  if (state.oom) return handed({ ...base, outcome: 'memory', exitCode: EXIT.memory, containerExitCode: state.exitCode });
  return handed({ ...base, outcome: state.exitCode === 0 ? 'pass' : 'fail', exitCode: state.exitCode });
}
