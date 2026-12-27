// The run file: one JSON file per live run in the state folder's runs folder,
// which says who owns the run, what it runs, its phase and how far it has got
// (docs/spec/04-claims-machine.md). The slot lock's answer carries only the run's id; everything
// else is here, where only the state folder's readers see it. Waiting runs
// take slots in the order they arrived, which the run files hold.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AthanorError } from './errors.js';

export type Phase = 'config' | 'image' | 'snapshot' | 'waiting' | 'starting' | 'running' | 'copying' | 'cleaning';

export interface RunFile {
  schema: 1;
  run: string;
  pid: number;
  parentPid: number;
  started: number;
  owner?: string;
  worktree: string;
  repo: string;
  branch: string;
  // The named command's name, or null for a command given on the command line.
  command: string | null;
  // The full argument array the container runs.
  args: string[];
  phase: Phase;
  phaseSince: number;
  // The image tag this run uses, once its build context is known (ATH-50).
  image?: string;
  waitingSince?: number;
  slot?: number;
  slotSince?: number;
  timeLimitSeconds: number;
  output: { lines: number; bytes: number; lastAt?: number };
  heartbeatAt: number;
}

// How often a run writes its file, in milliseconds, and how old a heartbeat
// may be before the run counts as gone.
export interface RunFileTimes {
  heartbeatMs: number;
  writeMs: number;
  liveMs: number;
}

export const RUN_FILE_TIMES: RunFileTimes = { heartbeatMs: 5000, writeMs: 2000, liveMs: 15000 };
// A run file this much older than its last heartbeat is removed by the next run.
export const OLD_RUN_FILE_MS = 10 * 60 * 1000;

const OWNER = /^[A-Za-z0-9 ._:@/+-]{1,64}$/;
const RUN_ID = /^[0-9a-f]{16}$/;
const FILE_NAME = /^([0-9a-f]{16})\.json$/;

// The owner label as given, or undefined when unset. An empty value counts as unset.
export function checkOwner(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!OWNER.test(value)) {
    const why = value.length > 64 ? `is ${value.length} characters long, over the 64 allowed` : 'holds a character other than letters, digits, space and . _ - : @ / +';
    throw new AthanorError(`ATHANOR_OWNER ${why}.`, 'Set ATHANOR_OWNER to at most 64 of those characters, such as a session name, or unset it.');
  }
  return value;
}

export const runsFolder = (home: string): string => join(home, 'runs');

// A live run's file, kept current by the run that owns it.
export class RunRecord {
  readonly data: RunFile;
  private readonly path: string;
  private readonly times: RunFileTimes;
  private lastWrite = 0;
  private pending: NodeJS.Timeout | undefined;
  private readonly heartbeat: NodeJS.Timeout;
  private removed = false;

  constructor(home: string, fields: Omit<RunFile, 'schema' | 'run' | 'pid' | 'parentPid' | 'phaseSince' | 'output' | 'heartbeatAt'>, times: RunFileTimes = RUN_FILE_TIMES) {
    const folder = runsFolder(home);
    mkdirSync(folder, { recursive: true });
    const run = randomBytes(8).toString('hex');
    const now = Date.now();
    this.data = {
      schema: 1, run, pid: process.pid, parentPid: process.ppid, ...fields,
      phaseSince: now, output: { lines: 0, bytes: 0 }, heartbeatAt: now,
    };
    this.path = join(folder, `${run}.json`);
    this.times = times;
    this.write();
    this.heartbeat = setInterval(() => this.write(), times.heartbeatMs);
    this.heartbeat.unref();
  }

  get id(): string {
    return this.data.run;
  }

  // A new phase, written at once.
  phase(phase: Phase, extra: Partial<RunFile> = {}): void {
    const now = Date.now();
    Object.assign(this.data, { phase, phaseSince: now }, extra);
    if (phase !== 'waiting') delete this.data.waitingSince;
    this.write();
  }

  // Counts a chunk of the test's output; the file follows within writeMs.
  output(chunk: Buffer | string): void {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    const o = this.data.output;
    o.bytes += Buffer.byteLength(text);
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) o.lines++;
    o.lastAt = Date.now();
    const wait = this.lastWrite + this.times.writeMs - Date.now();
    if (wait <= 0) this.write();
    else if (this.pending === undefined) {
      this.pending = setTimeout(() => { this.pending = undefined; this.write(); }, wait);
      this.pending.unref();
    }
  }

  // Writes a temporary file and renames it over the old one. A failed write
  // waits for the next tick and never ends the run.
  private write(): void {
    if (this.removed) return;
    const now = Date.now();
    this.data.heartbeatAt = now;
    this.lastWrite = now;
    const temp = `${this.path}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(this.data));
      renameSync(temp, this.path);
    } catch {
      try { rmSync(temp, { force: true }); } catch { /* left for clearStale */ }
    }
  }

  remove(): void {
    this.removed = true;
    clearInterval(this.heartbeat);
    if (this.pending !== undefined) clearTimeout(this.pending);
    try {
      rmSync(this.path, { force: true, maxRetries: 3 });
    } catch {
      // Left for the next run's clearing.
    }
  }
}

const isRunFile = (v: any): v is RunFile =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  v.schema === 1 && typeof v.run === 'string' && RUN_ID.test(v.run) &&
  Number.isInteger(v.pid) && Number.isInteger(v.parentPid) && Number.isFinite(v.started) &&
  typeof v.worktree === 'string' && typeof v.repo === 'string' && typeof v.branch === 'string' &&
  (v.command === null || typeof v.command === 'string') && Array.isArray(v.args) && v.args.every((a: unknown) => typeof a === 'string') &&
  typeof v.phase === 'string' && Number.isFinite(v.phaseSince) && Number.isFinite(v.heartbeatAt) &&
  Number.isFinite(v.timeLimitSeconds) && v.output !== null && typeof v.output === 'object' &&
  Number.isInteger(v.output.lines) && Number.isInteger(v.output.bytes) &&
  (v.owner === undefined || typeof v.owner === 'string') &&
  (v.image === undefined || typeof v.image === 'string') &&
  (v.waitingSince === undefined || Number.isFinite(v.waitingSince)) &&
  (v.slot === undefined || Number.isInteger(v.slot));

// Every well-formed run file, as untrusted JSON. A file mid-rename or
// malformed is skipped.
export function readRuns(home: string): RunFile[] {
  let names: string[];
  try {
    names = readdirSync(runsFolder(home));
  } catch {
    return [];
  }
  const runs: RunFile[] = [];
  for (const name of names) {
    const m = name.match(FILE_NAME);
    if (!m) continue;
    try {
      const v = JSON.parse(readFileSync(join(runsFolder(home), name), 'utf8'));
      if (isRunFile(v) && v.run === m[1]) runs.push(v);
    } catch {
      // Gone or half written; the next read sees it.
    }
  }
  return runs;
}

export const isLive = (r: RunFile, liveMs: number, now = Date.now()): boolean => now - r.heartbeatAt < liveMs;

// Live waiters in queue order: earliest waitingSince first, ties to the lower id.
export function queue(runs: RunFile[], liveMs: number, now = Date.now()): RunFile[] {
  return runs
    .filter((r) => r.phase === 'waiting' && r.waitingSince !== undefined && isLive(r, liveMs, now))
    .sort((a, b) => (a.waitingSince! - b.waitingSince!) || (a.run < b.run ? -1 : a.run > b.run ? 1 : 0));
}

// A span of milliseconds as 4m 12s, 15m or 3s.
export function span(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  if (m === 0) return `${sec}s`;
  return sec === 0 ? `${m}m` : `${m}m ${sec}s`;
}

// How many live waiters are ahead of this run.
export function ahead(home: string, run: string, liveMs: number, now = Date.now()): number {
  const order = queue(readRuns(home), liveMs, now);
  const i = order.findIndex((r) => r.run === run);
  return i === -1 ? order.length : i;
}

// Removes run files whose last heartbeat is more than OLD_RUN_FILE_MS old.
export function clearOldRunFiles(home: string, now = Date.now()): void {
  for (const r of readRuns(home)) {
    if (now - r.heartbeatAt > OLD_RUN_FILE_MS) {
      try { rmSync(join(runsFolder(home), `${r.run}.json`), { force: true }); } catch { /* another run may clear it */ }
    }
  }
  // Temporary files a killed write left: the same age rule, by their own time.
  let names: string[] = [];
  try { names = readdirSync(runsFolder(home)); } catch { return; }
  for (const name of names) {
    if (!/^[0-9a-f]{16}\.json\.[0-9a-f]{8}\.tmp$/.test(name)) continue;
    const path = join(runsFolder(home), name);
    try {
      if (now - statSync(path).mtimeMs > OLD_RUN_FILE_MS) rmSync(path, { force: true });
    } catch { /* gone */ }
  }
}

// Whether a process is still there, as far as this machine can tell.
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
