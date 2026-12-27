// athanor's core API: run, serve, status and prune (ADR 0003). It never prints,
// exits or registers signal handlers: it reports progress through onProgress,
// stops on an AbortSignal, and returns a result.
import { existsSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { AthanorError, EXIT, Interrupted } from './errors.js';
import { readMachineConfig, resolveRunLimit, resolveRunConfig, resolveServerLimit, loadConfiguration, sourceLine, DEFAULTS } from './run-config.js';
import type { ConfigFile, ConfigReport, MachineConfig } from './run-config.js';
import { repoRoot, branchOf, makeScratch, clearStale, snapshot, buildContext, resolveBase, packBase } from './git.js';
import { RunRecord, RUN_FILE_TIMES, checkOwner, readRuns, queue, ahead, span, isLive, clearOldRunFiles, processAlive } from './runs.js';
import type { RunFile, RunFileTimes } from './runs.js';
import type { ResolvedBase } from './git.js';
import { stateFolder, markUse, refreshMark, settleImage } from './image.js';
import type { ImageBuild } from './image.js';
import {
  prepareDocker, clearSlotContainer, listSlotContainers, listServerContainers, listAthanorImages,
  removeImage, removeContainer, isStoppedWithLabel, removeStoppedContainer, firstLine,
} from './docker.js';
import type { DockerCommand } from './docker.js';
import { acquire, ask, askServer, tryPruneLock } from './slots.js';
import type { Slot } from './slots.js';
import { containerSettings } from './container-settings.js';
import { runContainer } from './container-run.js';
import type { Handed, Outcome, Ran, Sink } from './container-run.js';
import { copyOut, checkOutputTarget, showName, workFolder, CopyError, CopyInterrupted, MAX_ENTRIES, COPY_TIME_MS } from './copy-out.js';
import type { OutputTarget } from './copy-out.js';

export { AthanorError };
export { BOOT, BOOT_BASE_SHA1, BOOT_BASE_SHA256 } from './container-settings.js';
export type { Outcome, Sink, ConfigFile, ConfigReport, RunFile };

const TAG_PATTERN = /^athanor:([0-9a-f]{32})$/;
const CONTAINER_ID = /^[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_BUDGET_MS = 5000;
const LAST_PRUNE = 'last-prune';

export interface RunOptions {
  // The folder to run in, inside the repo to test (default: the current folder).
  cwd?: string;
  // A command name from the configuration's commands, or `command` to give one.
  name?: string;
  command?: string[];
  // Arguments for the named command, which must set "args": true. Not with `command`.
  args?: string[];
  // Words the caller gave after the name without --. The run ends with a message that says how to give them.
  extraNames?: string[];
  // A new folder to copy the command's declared outputs into, after a test that ran and exited.
  output?: string;
  untracked?: boolean;
  // Files and folders to send even if git ignores them, each a path from cwd (ADR 0047).
  ignored?: string[];
  // A branch or tag whose history from the merge base onward rides in the
  // snapshot (ADR 0032). Overrides the named command's base key.
  base?: string;
  // A configuration file to read instead of the repo's own (ADR 0039).
  config?: ConfigFile;
  signal?: AbortSignal;
  onProgress?: (line: string) => void;
  stdout?: Sink | null;
  stderr?: Sink | null;
  // Who the caller is, such as a session name (ATHANOR_OWNER, docs/spec/04-claims-machine.md): at
  // most 64 letters, digits, spaces and . _ - : @ / +.
  owner?: string;
  // How long to wait for a slot, in whole minutes, before ending with exit 75
  // and outcome "busy" (docs/spec/04-claims-machine.md). Unset: as long as it takes.
  maxWaitMinutes?: number;
  /** @internal For tests (ADR 0003): the Docker command as an argument-array prefix. */
  docker?: DockerCommand;
  /** @internal For tests (ADR 0003): the name prefix for pipes and containers. */
  prefix?: string;
  /** @internal For tests (ADR 0003): maxWaitMinutes, in milliseconds. */
  maxWaitMs?: number;
  /** @internal For tests (ADR 0003): how often a waiting run says it still waits, in milliseconds. */
  waitNoticeMs?: number;
  /** @internal For tests (ADR 0003): how often the run file is written, and when a heartbeat is stale. */
  runFileTimes?: RunFileTimes;
  /** @internal For tests (ADR 0003, ATH-36): the clock the queue and post-run clean-up read, in milliseconds since 1970. */
  now?: () => number;
  /** @internal For tests (ADR 0003, ATH-36): timer scheduler for the post-run clean-up's 5-second ceiling. */
  cleanupAfter?: (ms: number, fn: () => void) => () => void;
  /** @internal For tests (ADR 0003): the time limit, in seconds. */
  timeLimitSeconds?: number;
  /** @internal For tests (ADR 0003): the grace the in-container timer adds, in seconds. */
  graceSeconds?: number;
  /** @internal For tests (ADR 0003): the most entries a copy accepts. */
  maxOutputEntries?: number;
  /** @internal For tests (ADR 0003): the time bound of a copy, in milliseconds. */
  copyTimeMs?: number;
  /** @internal For tests (ADR 0003): an existing folder to write the base's pack into. */
  basePackFolder?: string;
  /** @internal For tests (ADR 0003): called before each configuration-side file is read. */
  onSideFile?: (file: string) => void;
}

export interface RunResult {
  schema: 1;
  outcome: Outcome;
  exitCode: number;
  image?: { tag: string; built: boolean };
  snapshot?: { id: string; untracked: boolean };
  untrackedLeftOut?: number;
  // Set when a base is carried (ADR 0032): its full ref name, its tip and the
  // merge base, as full ids.
  base?: { ref: string; tip: string; mergeBase: string };
  // Set when an outside configuration was used (ADR 0039).
  config?: ConfigReport;
  waitedMs?: number;
  slot?: number;
  ranMs?: number;
  message?: string;
  // With message on an error: what to do instead, as the NEXT: line says it.
  next?: string;
  // Set when the test ran and exited but copying its outputs failed: the test's own
  // exit, or athanor's 137 after a memory run, when containerExitCode holds the
  // container's own exit (ADR 0030).
  testExitCode?: number;
  // Set when the memory limit killed a process: the container's own exit,
  // 137 when the test itself was killed or exited 137 (ADR 0030).
  containerExitCode?: number;
  // Set when outputs were copied. A folder is complete only when this is present.
  outputs?: { dir: string; files: number; bytes: number; skipped: number; missing: string[] };
}

// What a run has learned so far, for a result that ends it early.
type SoFar = Omit<RunResult, 'schema' | 'outcome' | 'exitCode'>;

// Every status option is for tests, so the shipped declarations give status()
// no options at all: an empty options type would accept any key.
/** @internal */
export interface StatusOptions {
  /** For tests (ADR 0003): the Docker command as an argument-array prefix. */
  docker?: DockerCommand;
  /** For tests (ADR 0003): the name prefix for pipes and containers. */
  prefix?: string;
  /** For tests (ADR 0003): how old a heartbeat may be before a run counts as gone, in milliseconds. */
  liveMs?: number;
}

export interface SlotStatus {
  slot: number;
  // As the holder reports them.
  pid?: number;
  started?: number;
  repo?: string;
  limit?: number;
  // The holder's run file id (docs/spec/04-claims-machine.md).
  run?: string;
  held?: true;
}

// A run as its run file reports it (docs/spec/04-claims-machine.md), with what status adds:
// whether its heartbeat is fresh, a waiter's place in the queue from 1, and
// whether the process that started it has ended.
export interface RunStatus extends RunFile {
  live: boolean;
  position?: number;
  callerEnded?: true;
}

// A container with an athanor slot label, and the labels its run gave it.
export interface ContainerStatus {
  name: string;
  slot: number;
  orphan: boolean;
  running: boolean;
  run?: string;
  owner?: string;
  repo?: string;
  command?: string;
  started?: string;
}

// A server lock, as its holder reports it (issue 35).
export interface ServerStatus {
  server: number;
  pid?: number;
  started?: number;
  repo?: string;
  name?: string;
  port?: number;
  held?: true;
}

export interface StatusResult {
  schema: 1;
  limit: number;
  limitSource: 'environment' | 'file' | 'default';
  slots: SlotStatus[];
  // Every run file: slot holders, waiters, runs before a slot, and runs that ended without cleaning up.
  runs: RunStatus[];
  containers: ContainerStatus[];
  serverLimit: number;
  serverLimitSource: 'file' | 'default';
  servers: ServerStatus[];
  serverContainers: { name: string; server: number; orphan: boolean }[];
}

export interface PruneOptions {
  dryRun?: boolean;
  days?: number;
  /** @internal For tests (ADR 0003): the Docker command as an argument-array prefix. */
  docker?: DockerCommand;
}

export interface PruneResult {
  schema: 1;
  dryRun: boolean;
  removed: string[];
  kept: string[];
}

function errorResult(error: AthanorError, partial: SoFar = {}): RunResult {
  return { schema: 1, outcome: 'error', exitCode: EXIT.setup, ...partial, message: error.message, next: error.next };
}

function interruptedResult(partial: SoFar): RunResult {
  return { schema: 1, outcome: 'interrupted', exitCode: EXIT.interrupted, ...partial };
}

// Run the named command (or `command`) in a fresh container. Returns the run
// result; athanor's own failures come back as outcome "error", exit 125.
export async function run(options: RunOptions = {}): Promise<RunResult> {
  const partial: SoFar = {};
  const held: { record?: RunRecord } = {};
  try {
    return await runInner(options, partial, held);
  } catch (error) {
    if (error instanceof Interrupted) return interruptedResult(partial);
    if (error instanceof AthanorError) return errorResult(error, partial);
    throw error;
  } finally {
    // The run file goes on every ending (docs/spec/04-claims-machine.md).
    held.record?.remove();
  }
}

function busyResult(partial: SoFar, limit: number): RunResult {
  const waited = Math.round((partial.waitedMs ?? 0) / 1000);
  return {
    schema: 1, outcome: 'busy', exitCode: EXIT.busy, ...partial,
    message: `no run slot came free in ${waited} s of waiting: all ${limit} stayed in use, so nothing ran.`,
    next: 'Run again later, or run athanor status to see who holds the slots.',
  };
}

// The Run: settle the image, take a snapshot, wait for a slot, run the
// container, and return its outcome.
async function runInner(options: RunOptions, partial: SoFar, held: { record?: RunRecord }): Promise<RunResult> {
  const {
    cwd = process.cwd(),
    name,
    command: override,
    args,
    extraNames,
    output,
    untracked = false,
    ignored = [],
    signal,
    onProgress = () => {},
    stdout = null,
    stderr = null,
    docker = ['docker'],
    prefix = 'athanor',
  } = options;
  const env = process.env;
  // Both checked before anything else, and before any Docker call (docs/spec/04-claims-machine.md).
  const owner = checkOwner(options.owner);
  const { maxWaitMinutes } = options;
  if (maxWaitMinutes !== undefined && !(Number.isInteger(maxWaitMinutes) && maxWaitMinutes >= 1)) {
    throw new AthanorError(`The most minutes to wait for a slot must be a whole number from 1, not ${String(maxWaitMinutes)}.`, 'Give a whole number of minutes, such as --max-wait 8, or leave it out to wait as long as it takes.');
  }
  const times = options.runFileTimes ?? RUN_FILE_TIMES;
  const now = options.now ?? Date.now;

  const home = stateFolder();
  clearStale(home);
  clearOldRunFiles(home);
  const machine = readMachineConfig(home);
  const { limit } = resolveRunLimit(env, machine);
  const root = await repoRoot(cwd);
  const configuration = loadConfiguration(root, options.config);
  if (configuration.outside !== undefined) {
    partial.config = configuration.outside;
    onProgress(sourceLine(configuration.outside));
  }
  const config = resolveRunConfig(root, machine, { name, command: override, args, extraNames, base: options.base }, configuration);
  const { limits, command } = config;
  // The --output checks, before any Docker call (ADR 0023).
  let target: OutputTarget | undefined;
  if (output !== undefined) {
    if (config.outputs.length === 0) {
      throw new AthanorError('The command to run has no outputs, so --output has nothing to copy.', 'Declare "outputs" on a named command in the object form, or leave --output out.');
    }
    target = checkOutputTarget(output, cwd);
  }
  for (const path of ignored) {
    if (!existsSync(resolve(cwd, path))) {
      throw new AthanorError(`The path "${showName(path)}", given with --ignored, doesn't exist.`, 'Fix the path, which is taken from the current folder, or leave it out.');
    }
  }
  const timeLimitSeconds = options.timeLimitSeconds ?? config.timeLimitSeconds;
  const graceSeconds = options.graceSeconds ?? 60;

  // The run file, from here to the end of the run (docs/spec/04-claims-machine.md).
  const commandName = override === undefined ? (name ?? 'test') : null;
  const record = new RunRecord(home, {
    ...(owner !== undefined ? { owner } : {}),
    started: Date.now(), worktree: root, repo: basename(root), branch: await branchOf(root),
    command: commandName, args: command, phase: 'config', timeLimitSeconds,
  }, times);
  held.record = record;

  const { driver, notices, pinned, local } = await prepareDocker(docker, env, config.docker);
  for (const notice of notices) onProgress(notice);
  // Every Docker call from here on runs with the checked context and builder pinned.
  // A docker-container builder keeps its result in the build cache unless told to load it.
  const buildOptions = driver === 'docker-container' ? ['--load'] : [];

  const scratch = await makeScratch(home, root);
  let slot: Slot | null = null;
  let result: RunResult;
  try {
    // The image: found, or built before waiting for a slot (T1).
    record.phase('image');
    const ctx = await buildContext(root, scratch, config.build, { signal, onSideFile: options.onSideFile });
    refreshMark(home, ctx.hash, now());
    record.phase('image', { image: ctx.tag });
    const image: ImageBuild = { docker, env: pinned, root, scratch, ctx, dockerfile: config.build.dockerfileInContext, buildOptions, stderr, signal };
    partial.image = { tag: ctx.tag, built: false };
    if (await settleImage(image, () => onProgress(`building the test image ${ctx.tag} from ${config.dockerfileAsSet}.`))) {
      partial.image.built = true;
    }
    markUse(home, ctx.hash, now());

    record.phase('snapshot');
    const snap = await snapshot(root, scratch, { untracked, ignored, cwd });
    partial.snapshot = { id: snap.id, untracked: snap.untracked };
    partial.untrackedLeftOut = snap.untrackedLeftOut;
    if (snap.untrackedLeftOut > 0) {
      onProgress(`left out ${snap.untrackedLeftOut} untracked file${snap.untrackedLeftOut === 1 ? '' : 's'}. Add them to git, or run with --untracked to include them.`);
    }
    if (signal?.aborted) return interruptedResult(partial);

    // The base, resolved and checked before a slot is taken (ADR 0032).
    let base: ResolvedBase | undefined;
    if (config.base !== undefined) {
      base = await resolveBase(root, scratch, snap, config.base);
      partial.base = { ref: base.ref, tip: base.tip, mergeBase: base.mergeBase };
      onProgress(`base ${showName(config.base.name)} at ${base.tip.slice(0, 12)}, merge base ${base.mergeBase.slice(0, 12)}.`);
      if (signal?.aborted) return interruptedResult(partial);
    }

    // The queue: every run joins it, and the earliest live waiter takes the
    // next free slot (docs/spec/04-claims-machine.md).
    const waitStart = Date.now();
    record.phase('waiting', { waitingSince: waitStart });
    const waitStop = new AbortController();
    const onStop = (): void => waitStop.abort();
    if (signal?.aborted) waitStop.abort();
    signal?.addEventListener('abort', onStop, { once: true });
    const maxWaitMs = options.maxWaitMs ?? (maxWaitMinutes !== undefined ? maxWaitMinutes * 60000 : undefined);
    let gaveUp = false;
    const giveUp = maxWaitMs === undefined ? undefined : setTimeout(() => { gaveUp = true; waitStop.abort(); }, maxWaitMs);
    // A waiting run says its place when it changes, and that it still waits
    // each minute (docs/spec/04-claims-machine.md).
    const runsAhead = (n: number): string => `${n === 0 ? 'no run' : n === 1 ? '1 run' : `${n} runs`} ahead of this one`;
    let place: number | undefined;
    let notice: ReturnType<typeof setInterval> | undefined;
    try {
      slot = await acquire({
        prefix,
        limit,
        signal: waitStop.signal,
        info: { pid: process.pid, started: Date.now(), repo: basename(root), run: record.id },
        mayTake: () => ahead(home, record.id, times.liveMs, now()) === 0,
        onWait: () => {
          place = ahead(home, record.id, times.liveMs, now());
          onProgress(`waiting for a free run slot: all ${limit} are in use, ${runsAhead(place)}. athanor status shows who holds them.`);
          notice = setInterval(() => {
            onProgress(`still waiting for a free run slot after ${span(Date.now() - waitStart)}: all ${limit} are in use, ${runsAhead(place ?? 0)}.`);
          }, options.waitNoticeMs ?? 60000);
          notice.unref();
        },
        onRound: () => {
          if (place === undefined) return;
          const n = ahead(home, record.id, times.liveMs, now());
          if (n !== place) {
            place = n;
            onProgress(`waiting for a free run slot: the queue moved, ${runsAhead(n)}.`);
          }
        },
      });
    } finally {
      clearTimeout(giveUp);
      clearInterval(notice);
      signal?.removeEventListener('abort', onStop);
    }
    partial.waitedMs = Date.now() - waitStart;
    if (!slot) return gaveUp && !signal?.aborted ? busyResult(partial, limit) : interruptedResult(partial);
    partial.slot = slot.slot;
    record.phase('starting', { slot: slot.slot, slotSince: Date.now() });
    await warnOnOtherLimits(prefix, slot.slot, limit, onProgress);

    // A prune may have removed the tag while this run waited.
    refreshMark(home, ctx.hash, now());
    if (await settleImage(image, () => onProgress(`the test image ${ctx.tag} is no longer in Docker (a prune may have removed it while this run waited); building it again.`))) {
      partial.image.built = true;
    }
    // The base's pack, built once the slot is held, so its copy of the history
    // sits in the state folder for as short a time as the run allows (ADR 0032).
    let added: string[] = [];
    if (base !== undefined) {
      try {
        added = await packBase(root, scratch, snap, base, { folder: options.basePackFolder, signal });
      } catch (error) {
        if (signal?.aborted) return interruptedResult(partial);
        throw error;
      }
      if (signal?.aborted) return interruptedResult(partial);
    }
    const container = containerSettings({
      limits, timeLimitSeconds, graceSeconds, prefix, slot: slot.slot, tag: ctx.tag, command,
      ...(base !== undefined ? { baseFormat: scratch.format } : {}),
      labels: {
        run: record.id, repo: basename(root), started: new Date(record.data.started).toISOString(),
        ...(owner !== undefined ? { owner } : {}), ...(commandName !== null ? { command: commandName } : {}),
      },
    });
    await clearSlotContainer(docker, container.name, pinned);
    if (signal?.aborted) return interruptedResult(partial);

    // The test's output is counted as it streams; no copy is kept (docs/spec/04-claims-machine.md).
    const counted = (sink: Sink | null): Sink => ({ write: (c) => { record.output(c); return sink?.write(c); } });
    record.phase('running');
    const handed = await runContainer({
      docker, env: pinned, root, scratch, snapshotId: snap.id, added, container, timeLimitSeconds,
      stdout: counted(stdout), stderr: counted(stderr), signal,
    });
    const { ran } = handed;
    // Copy out only when the test ran and exited (pass, fail, or the memory limit,
    // which leaves the container stopped with what the test wrote), while the slot
    // is held and before the container goes. Then every cp and the removal use
    // the container's ID; any other path removes it by name.
    const copies = target !== undefined && (ran.outcome === 'pass' || ran.outcome === 'fail' || ran.outcome === 'memory');
    let tail: Partial<RunResult> = {};
    try {
      markUse(home, ctx.hash, now());
      if (copies && target) {
        record.phase('copying');
        tail = await copyStep({
          docker, env: pinned, handed, outputs: config.outputs, target, maxBytes: config.maxOutputBytes,
          maxEntries: options.maxOutputEntries ?? MAX_ENTRIES, timeMs: options.copyTimeMs ?? COPY_TIME_MS,
          signal, onProgress,
        });
      }
    } finally {
      record.phase('cleaning');
      await removeContainer(docker, copies && handed.id !== undefined ? handed.id : container.name, pinned);
    }
    result = { schema: 1, ...partial, ...ran, ...tail };
  } finally {
    if (slot) await slot.release();
    scratch.remove();
  }
  const containerRan = result.outcome === 'pass' || result.outcome === 'fail' || result.outcome === 'timeout' || result.outcome === 'memory' || result.testExitCode !== undefined;
  if (containerRan && local && !signal?.aborted) {
    // Remove our own run file before clean-up so it is never seen as live (ATH-50).
    record.remove();
    await autoCleanup({
      home, machine, docker, env: pinned, prefix, signal, liveMs: times.liveMs,
      now, cleanupAfter: options.cleanupAfter, onProgress,
    });
  }
  return result;
}

interface CopyStep {
  docker: DockerCommand;
  env: NodeJS.ProcessEnv;
  handed: Handed;
  outputs: string[];
  target: OutputTarget;
  maxBytes: number;
  maxEntries: number;
  timeMs: number;
  signal?: AbortSignal;
  onProgress: (line: string) => void;
}

// The copy, as the fields it adds to (or changes in) the run's result.
async function copyStep(c: CopyStep): Promise<Partial<RunResult>> {
  const testExit = c.handed.ran.exitCode;
  try {
    const work = workFolder(c.handed.workLines);
    if (c.handed.id === undefined) throw new CopyError('athanor could not read the container\'s ID, so it cannot copy from it.', 'Check that Docker is running, then run again, or run without --output.');
    const copied = await copyOut({
      docker: c.docker, env: c.env, id: c.handed.id, work, outputs: c.outputs, target: c.target,
      maxBytes: c.maxBytes, maxEntries: c.maxEntries, timeMs: c.timeMs,
      signal: c.signal, onProgress: c.onProgress,
    });
    const notFound = copied.missing.length > 0 ? `, ${copied.missing.length} declared output${copied.missing.length === 1 ? '' : 's'} not found` : '';
    c.onProgress(`copied ${copied.files} file${copied.files === 1 ? '' : 's'} into ${c.target.asTyped} (${copied.skipped} skipped${notFound}).`);
    return { outputs: { dir: c.target.asTyped, ...copied } };
  } catch (error) {
    if (error instanceof CopyInterrupted) return { outcome: 'interrupted', exitCode: EXIT.interrupted };
    if (error instanceof CopyError) {
      return {
        outcome: 'error', exitCode: EXIT.setup, testExitCode: testExit,
        message: `The test exited ${exitedHow(c.handed.ran)}, but its outputs could not be copied: ${error.message}`,
        next: error.next,
      };
    }
    throw error;
  }
}

// How the test ended, for a copy-failure message: its exit, and what the memory limit did.
function exitedHow(ran: Ran): string {
  if (ran.outcome !== 'memory') return String(ran.exitCode);
  if (ran.containerExitCode === undefined || ran.containerExitCode === EXIT.memory) return `${ran.exitCode} after hitting the memory limit`;
  return `${ran.containerExitCode} after the memory limit killed a process in the container`;
}

async function warnOnOtherLimits(prefix: string, slot: number, limit: number, onProgress: (line: string) => void): Promise<void> {
  const checks = [];
  for (let n = 1; n <= limit + 1; n++) if (n !== slot) checks.push(ask(prefix, n).then((r) => ({ n, ...r })));
  const answers = await Promise.all(checks);
  const above = answers.find((a) => a.n === limit + 1 && a.held);
  const differs = answers.map((a) => (a.held ? a.answer : undefined)).find((answer) => answer !== undefined && answer.limit !== limit);
  if (above || differs) {
    onProgress(`warning: another caller uses a different run limit (this run uses ${limit}${differs ? `, a holder reports ${differs.limit}` : `, but slot ${limit + 1} is held`}). Set the same ATHANOR_MAX_RUNS or maxRuns for every caller.`);
  }
}

// Who holds each slot, and which athanor containers exist. Starts nothing.
export function status(): Promise<StatusResult>;
/** @internal */
export function status(options: StatusOptions): Promise<StatusResult>;
export async function status(options: StatusOptions = {}): Promise<StatusResult> {
  const { docker = ['docker'], prefix = 'athanor', liveMs = RUN_FILE_TIMES.liveMs } = options;
  const home = stateFolder();
  const machine = readMachineConfig(home);
  const { limit, source } = resolveRunLimit(process.env, machine);
  // Both limits are checked before any lock is asked and any Docker call.
  const serverLimit = resolveServerLimit(machine);
  const slots: SlotStatus[] = [];
  const held = new Set<number>();
  for (let n = 1; n <= limit; n++) {
    const r = await ask(prefix, n);
    if (r.held) held.add(n);
    const entry: SlotStatus = { slot: n };
    if (r.held && r.answer) {
      Object.assign(entry, { pid: r.answer.pid, started: r.answer.started, repo: r.answer.repo, limit: r.answer.limit });
      if (r.answer.run !== undefined) entry.run = r.answer.run;
    }
    if (r.held) entry.held = true;
    slots.push(entry);
  }
  const names = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-slot-\\d+$`);
  const containers: ContainerStatus[] = (await listSlotContainers(docker))
    .filter((c) => names.test(c.name))
    .map(({ image: _image, id: _id, ...c }) => ({ ...c, orphan: !held.has(c.slot) }));

  // Every run file: holders by slot, then waiters by position, then the rest.
  const now = Date.now();
  const files = readRuns(home);
  const order = queue(files, liveMs, now).map((r) => r.run);
  const holding = new Set(slots.map((s) => s.run).filter((r) => r !== undefined));
  const runs: RunStatus[] = files.map((r) => {
    const entry: RunStatus = { ...r, live: isLive(r, liveMs, now) || holding.has(r.run) };
    const at = order.indexOf(r.run);
    if (at !== -1) entry.position = at + 1;
    if (entry.live && !processAlive(r.parentPid)) entry.callerEnded = true;
    return entry;
  });
  const rank = (r: RunStatus): number => (r.slot !== undefined && holding.has(r.run) ? r.slot : r.position !== undefined ? 1000 + r.position : r.live ? 2000 : 3000);
  runs.sort((a, b) => rank(a) - rank(b) || a.started - b.started);

  const serverNames = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-server-\\d+$`);
  const serverContainers = (await listServerContainers(docker)).filter((c) => serverNames.test(c.name));
  const heldServers = new Set<number>();
  const servers: ServerStatus[] = [];
  // A container above the limit (left after maxServers was lowered) is asked about too, so a live one is not called an orphan.
  const asked = Math.max(serverLimit.limit, ...serverContainers.map((c) => c.server));
  for (let n = 1; n <= asked; n++) {
    const r = await askServer(prefix, n);
    if (r.held) heldServers.add(n);
    if (n > serverLimit.limit) continue;
    const entry: ServerStatus = { server: n };
    if (r.held && r.answer) {
      Object.assign(entry, { pid: r.answer.pid, started: r.answer.started, repo: r.answer.repo, name: r.answer.name });
      if (r.answer.port !== undefined) entry.port = r.answer.port;
    }
    if (r.held) entry.held = true;
    servers.push(entry);
  }
  return {
    schema: 1, limit, limitSource: source, slots, runs, containers,
    serverLimit: serverLimit.limit, serverLimitSource: serverLimit.source, servers,
    serverContainers: serverContainers.map((c) => ({ name: c.name, server: c.server, orphan: !heldServers.has(c.server) })),
  };
}

const isStartingRun = (r: RunFile): boolean => (r.phase === 'config' || r.phase === 'image') && r.image === undefined;

interface PruneImagesOptions {
  home: string;
  docker: DockerCommand;
  days: number;
  dryRun: boolean;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  now: () => number;
  liveMs?: number;
  inUse?: Set<string>;
  deadline?: number;
  onTimeout?: () => void;
  yieldOnStarting?: boolean;
}

// Shared image-pruning logic used by manual `athanor prune` and daily post-run
// clean-up (ATH-50).
async function pruneImages(o: PruneImagesOptions): Promise<{ removed: string[]; kept: string[] }> {
  const { home, docker, days, dryRun, env, signal, now, liveMs = RUN_FILE_TIMES.liveMs, deadline, onTimeout, yieldOnStarting = false } = o;
  const removed: string[] = [];
  const kept: string[] = [];
  const candidates: { tag: string; mark: string }[] = [];
  for (const tag of await listAthanorImages(docker, env, signal)) {
    if (signal?.aborted) return { removed, kept };
    const match = tag.match(TAG_PATTERN);
    if (!match) continue;
    const mark = join(home, 'images', match[1]!);
    if (!existsSync(mark)) {
      if (!dryRun) markUse(home, match[1]!, now());
      kept.push(tag);
      continue;
    }
    if (now() - statSync(mark).mtimeMs <= days * DAY_MS) {
      kept.push(tag);
      continue;
    }
    candidates.push({ tag, mark });
  }
  if (candidates.length === 0) return { removed, kept };

  const inUse = o.inUse !== undefined
    ? new Set(o.inUse)
    : new Set([...(await listSlotContainers(docker, env, signal)), ...(await listServerContainers(docker, env, signal))].map((c) => c.image));
  for (const r of readRuns(home)) {
    if (isLive(r, liveMs, now()) && r.image !== undefined) inUse.add(r.image);
  }

  for (const { tag, mark } of candidates) {
    if (signal?.aborted) break;
    if (deadline !== undefined && now() >= deadline) { onTimeout?.(); break; }
    if (inUse.has(tag)) { kept.push(tag); continue; }
    // Re-stat right before removal: a concurrent run may have refreshed the mark.
    try {
      if (now() - statSync(mark).mtimeMs <= days * DAY_MS) { kept.push(tag); continue; }
    } catch {
      kept.push(tag);
      continue;
    }
    const live = readRuns(home).filter((r) => isLive(r, liveMs, now()));
    if (live.some((r) => r.image === tag)) { kept.push(tag); continue; }
    if (yieldOnStarting && live.some(isStartingRun)) { kept.push(tag); break; }
    if (dryRun) { removed.push(tag); continue; }
    const ok = await removeImage(docker, tag, env, signal);
    if (signal?.aborted) break;
    if (ok) removed.push(tag);
    else kept.push(tag);
  }
  return { removed, kept };
}

function isPruneDue(home: string, nowMs: number): boolean {
  try {
    return nowMs - statSync(join(home, LAST_PRUNE)).mtimeMs >= DAY_MS;
  } catch {
    return true;
  }
}

function touchLastPrune(home: string, whenMs: number): void {
  const file = join(home, LAST_PRUNE);
  try {
    if (!existsSync(file)) writeFileSync(file, '');
    const when = new Date(whenMs);
    utimesSync(file, when, when);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'error';
    throw new Error(`could not update ${LAST_PRUNE} (${code})`);
  }
}

function removedSummary(containers: number, images: number): string {
  const parts: string[] = [];
  if (containers > 0) parts.push(`${containers} stopped container${containers === 1 ? '' : 's'}`);
  if (images > 0) parts.push(`${images} old image${images === 1 ? '' : 's'}`);
  return parts.join(' and ');
}

function cleanupErrorLine(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return `automatic clean-up failed (${firstLine(raw) || 'unknown error'}); the run result is unchanged. Run athanor prune to prune old images by hand.`;
}

interface AutoCleanupOptions {
  home: string;
  machine: MachineConfig;
  docker: DockerCommand;
  env: NodeJS.ProcessEnv;
  prefix: string;
  signal?: AbortSignal;
  liveMs: number;
  now: () => number;
  cleanupAfter?: (ms: number, fn: () => void) => () => void;
  onProgress: (line: string) => void;
}

// Once a day on a local engine, remove stopped orphan athanor containers and
// old athanor images, bounded to 5 seconds. Never throws or alters a run's outcome.
async function autoCleanup(o: AutoCleanupOptions): Promise<void> {
  const { home, machine, docker, env, prefix, signal, liveMs, now, cleanupAfter, onProgress } = o;
  if (!isPruneDue(home, now())) return;
  let release: (() => Promise<void>) | null = null;
  try {
    release = await tryPruneLock(prefix);
  } catch (error) {
    onProgress(cleanupErrorLine(error));
    return;
  }
  if (!release) return;

  let removedContainers = 0;
  let removedImages = 0;
  let timedOut = false;
  let cancelTimer: () => void = () => {};
  let onCallerAbort: (() => void) | undefined;
  try {
    if (!isPruneDue(home, now())) return;
    if (readRuns(home).some((r) => isLive(r, liveMs, now()) && isStartingRun(r))) return;
    touchLastPrune(home, now());

    const deadline = now() + CLEANUP_BUDGET_MS;
    const stop = new AbortController();
    const schedule = cleanupAfter ?? ((ms: number, fn: () => void) => {
      const t = setTimeout(fn, ms);
      t.unref();
      return () => clearTimeout(t);
    });
    cancelTimer = schedule(CLEANUP_BUDGET_MS, () => { timedOut = true; stop.abort(); });
    onCallerAbort = (): void => { stop.abort(); };
    if (signal?.aborted) stop.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const overBudget = (): boolean => {
      if (stop.signal.aborted) return true;
      if (now() >= deadline) { timedOut = true; stop.abort(); return true; }
      return false;
    };

    const slots = await listSlotContainers(docker, env, stop.signal);
    if (!overBudget()) {
      const servers = await listServerContainers(docker, env, stop.signal);
      const removedIds = new Set<string>();
      const candidates: { kind: 'slot' | 'server'; id: string; n: number }[] = [
        ...slots.filter((c) => !c.running && Number.isInteger(c.slot) && c.slot >= 1 && c.name === `${prefix}-slot-${c.slot}` && CONTAINER_ID.test(c.id))
          .map((c) => ({ kind: 'slot' as const, id: c.id, n: c.slot })),
        ...servers.filter((c) => !c.running && Number.isInteger(c.server) && c.server >= 1 && c.name === `${prefix}-server-${c.server}` && CONTAINER_ID.test(c.id))
          .map((c) => ({ kind: 'server' as const, id: c.id, n: c.server })),
      ];
      for (const c of candidates) {
        if (overBudget()) break;
        const left = Math.min(1000, Math.max(1, deadline - now()));
        const locked = c.kind === 'slot' ? await ask(prefix, c.n, left) : await askServer(prefix, c.n, left);
        if (overBudget()) break;
        if (locked.held) continue;
        const label = c.kind === 'slot' ? 'athanor.slot' : 'athanor.server';
        if (!(await isStoppedWithLabel(docker, c.id, label, String(c.n), env, stop.signal))) continue;
        if (overBudget()) break;
        if (await removeStoppedContainer(docker, c.id, c.kind === 'server', env, stop.signal)) {
          removedIds.add(c.id);
          removedContainers++;
        }
      }
      if (!overBudget()) {
        const inUse = new Set([...slots, ...servers].filter((c) => !removedIds.has(c.id)).map((c) => c.image));
        const { removed } = await pruneImages({
          home, docker, days: machine.values.pruneDays ?? DEFAULTS.pruneDays, dryRun: false,
          env, signal: stop.signal, now, liveMs, inUse, deadline,
          onTimeout: () => { timedOut = true; stop.abort(); },
          yieldOnStarting: true,
        });
        removedImages = removed.length;
      }
    }
    if (signal?.aborted && !timedOut) return;
    if (timedOut) {
      const done = removedSummary(removedContainers, removedImages);
      onProgress(`automatic clean-up stopped after 5 s${done ? ` (removed ${done})` : ''}; the run result is unchanged. Run athanor prune to prune old images by hand.`);
    } else if (removedContainers > 0 || removedImages > 0) {
      onProgress(`cleaned up ${removedSummary(removedContainers, removedImages)}.`);
    }
  } catch (error) {
    if (signal?.aborted && !timedOut) return;
    if (timedOut) {
      const done = removedSummary(removedContainers, removedImages);
      onProgress(`automatic clean-up stopped after 5 s${done ? ` (removed ${done})` : ''}; the run result is unchanged. Run athanor prune to prune old images by hand.`);
    } else {
      onProgress(cleanupErrorLine(error));
    }
  } finally {
    cancelTimer();
    if (onCallerAbort !== undefined) signal?.removeEventListener('abort', onCallerAbort);
    await release();
  }
}

// Remove athanor image tags whose last use is older than `days` days.
export async function prune(options: PruneOptions = {}): Promise<PruneResult> {
  const { docker = ['docker'], dryRun = false } = options;
  const home = stateFolder();
  clearStale(home);
  const machine = readMachineConfig(home);
  const days = options.days ?? machine.values.pruneDays ?? DEFAULTS.pruneDays;
  const { removed, kept } = await pruneImages({ home, docker, days, dryRun, now: Date.now });
  return { schema: 1, dryRun, removed, kept };
}

export { serve } from './serve.js';
export type { ServeOptions, ServeResult, Serving, ServeOutcome } from './serve.js';
export { SERVE_BOOT } from './serve-settings.js';
