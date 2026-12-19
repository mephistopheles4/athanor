// Shared test helpers. Every test gets its own state folder and name prefix,
// so no test touches a live machine's slots, configuration or image marks.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { run } from '#dist/index.js';
import { testPrograms } from '#dist/proc.js';
import { fakeDocker as fakeDockerProgram } from './fake-docker.ts';
import type { RunResult } from '#dist/index.js';
import { until, CHILD_LIMIT_MS } from './wait.ts';

// A refusal as the user reads it: the message, then its way out (ATH-25).
// Fails when the refusal names no next step.
export function said(result: { message?: string; next?: string }): string {
  assert.ok(typeof result.next === 'string' && result.next.trim() !== '', `the refusal names its way out: ${JSON.stringify(result)}`);
  return `${result.message} ${result.next}`;
}

const here = dirname(fileURLToPath(import.meta.url));
export const bin = join(here, '..', 'bin', 'athanor.mjs');
export const fakeDocker = join(here, 'fake-docker.ts');

// The fake Docker as plain JavaScript, its types stripped once per test
// process (ATH-10). Node strips a .ts file's types on every start, which cost
// more than half of each fake call; a test makes thousands of them.
let fakeDockerJs: string | undefined;
function strippedFake(): string {
  if (fakeDockerJs === undefined) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'athanor-fakejs-')));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    fakeDockerJs = join(dir, 'fake-docker.mjs');
    writeFileSync(fakeDockerJs, stripTypeScriptTypes(readFileSync(fakeDocker, 'utf8')));
    // The fake's one import that is not a type.
    writeFileSync(join(dir, 'wait.ts'), readFileSync(join(here, 'wait.ts')));
  }
  return fakeDockerJs;
}

export function tempDir(t?: TestContext, label = 'athanor-test-'): string {
  // The native form gives the long name of a Windows 8.3 short folder (RUNNER~1), as the core does.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), label)));
  t?.after?.(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

export function uniquePrefix(): string {
  return `athanor-t${randomBytes(4).toString('hex')}`;
}

// Run the CLI as a child process. Returns { code, stdout, stderr }.
export interface CliResult { code: number | null; stdout: string; stderr: string }

export function cli(args: string[], { cwd, env = {}, input }: { cwd?: string; env?: Record<string, string>; input?: string } = {}): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.stdin.end(input ?? '');
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// A committer for the helpers' own git calls. A clone or ref update writes a
// reflog entry, and with no identity git looks up the host's name for an
// email; in a container with no network that waits 5 s each time.
const COMMITTER = { GIT_COMMITTER_NAME: 'athanor-test', GIT_COMMITTER_EMAIL: 'athanor-test@localhost' };

export function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
  const r = spawnSync('git', args, { cwd, env: { ...COMMITTER, ...process.env, ...env }, encoding: 'utf8', shell: false, timeout: CHILD_LIMIT_MS });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

// A repo with one commit holding the given files, a package.json (unless
// packageJson is false), and the athanor key in it when athanor is set.
export interface RepoOptions {
  files?: Record<string, string>;
  athanor?: unknown;
  commit?: boolean;
  packageExtra?: Record<string, unknown>;
  objectFormat?: string;
  // false writes no package.json, for a repo whose configuration is in athanor.json.
  packageJson?: boolean;
  // The start of the repo folder's name (default athanor-repo-).
  label?: string;
}

export function makeRepo(t: TestContext, { files = {}, athanor, commit = true, packageExtra = {}, objectFormat, packageJson = true, label = 'athanor-repo-' }: RepoOptions = {}): string {
  const dir = tempDir(t, label);
  git(dir, ['init', '-q', '-b', 'main', ...(objectFormat ? [`--object-format=${objectFormat}`] : [])]);
  git(dir, ['config', 'user.name', 'test']);
  git(dir, ['config', 'user.email', 'test@localhost']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  // A commit starts git's maintenance in the background, whose lock file can
  // vanish while a test copies the repo's .git folder.
  git(dir, ['config', 'maintenance.auto', 'false']);
  const pkg: Record<string, unknown> = { name: 'fixture', private: true, ...packageExtra };
  if (athanor !== undefined) pkg.athanor = athanor;
  const all = {
    ...(packageJson ? { 'package.json': JSON.stringify(pkg, null, 2) + '\n' } : {}),
    'test/Dockerfile': 'FROM alpine:3.20\n',
    ...files,
  };
  writeFiles(dir, all);
  if (commit) {
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'initial']);
  }
  return dir;
}

export function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

const ISOLATED_ENV = ['ATHANOR_HOME', 'ATHANOR_MAX_RUNS', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'BUILDX_BUILDER', 'ATHANOR_ALLOW_REMOTE_DOCKER'];

// Give a test its own state folder and clear every environment value athanor
// reads; restore them afterwards. Returns the state folder.
export function isolate(t: TestContext, env: Record<string, string> = {}): string {
  const saved = Object.fromEntries(ISOLATED_ENV.map((k) => [k, process.env[k]]));
  for (const k of ISOLATED_ENV) delete process.env[k];
  const home = tempDir(t, 'athanor-home-');
  Object.assign(process.env, { ATHANOR_HOME: home, ...env });
  t.after(() => {
    for (const k of ISOLATED_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  return home;
}

// A fake Docker with its own scenario folder. calls() returns the recorded
// argument arrays (and tar listings), oldest first.
export interface Call { args: string[]; at?: number; finished?: boolean; tar?: TarEntry[]; env?: { context?: string; builder?: string; tlsVerify?: string; hasPath: boolean } }
export interface TarEntry { name: string; type: string; mode: string; content: string | undefined }

export type Fake = ReturnType<typeof fake>;

// The fake runs in the test's own process (ATH-14): its Docker command is a
// name the core's process starter hands to fakeDocker, so a call starts no
// process. A build that leaves a grandchild holding its output open is
// something only a process can do, so that scenario gets the fake as a process.
let programs = 0;
export function fake(t: TestContext, scenario: Record<string, unknown> = {}) {
  const dir = tempDir(t, 'athanor-fake-');
  writeFileSync(join(dir, 'scenario.json'), JSON.stringify(scenario));
  let docker = [process.execPath, strippedFake(), dir];
  if (!scenario.buildGrandchild) {
    const name = `athanor-fake-docker-${process.pid}-${++programs}`;
    testPrograms.set(name, (argv, io) => fakeDockerProgram({ argv, ...io }));
    t.after?.(() => { testPrograms.delete(name); });
    docker = [name, dir];
  }
  return {
    dir,
    docker,
    setScenario: (s: Record<string, unknown>) => writeFileSync(join(dir, 'scenario.json'), JSON.stringify(s)),
    addContainer: (name: string, labels: Record<string, string>, image = 'athanor:old') => {
      mkdirSync(join(dir, 'containers'), { recursive: true });
      writeFileSync(join(dir, 'containers', encodeURIComponent(name) + '.json'), JSON.stringify({ name, labels, image, running: true }));
    },
    addImage: (tag: string) => {
      mkdirSync(join(dir, 'images'), { recursive: true });
      writeFileSync(join(dir, 'images', encodeURIComponent(tag) + '.json'), JSON.stringify({ tag }));
    },
    calls: (): Call[] => {
      try {
        return readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
  };
}

export const callsOf = (calls: Call[], verb: string): Call[] => calls.filter((c) => c.args[0] === verb);

// A run's labels that change from run to run and repo to repo (its id, start
// and repo folder name, docs/spec/04-claims-machine.md), steadied so two runs' arguments compare.
export const steadyLabels = (args: string[]): string[] => args.map((a) => a.replace(/^athanor\.(run|started|repo)=.*$/s, 'athanor.$1=<varies>'));

// A stream stand-in that keeps what is written to it.
export function collector() {
  const parts: Buffer[] = [];
  return { write: (c: string | Uint8Array): boolean => { parts.push(Buffer.from(c)); return true; }, text: () => Buffer.concat(parts).toString('utf8') };
}

// A file's bytes from a recorded tar listing, or undefined.
export function tarFile(entries: TarEntry[], name: string): string | undefined {
  const entry = entries.find((e) => e.name === name && e.type === '0');
  return entry ? Buffer.from(entry.content!, 'base64').toString('utf8') : undefined;
}

export const tarNames = (entries: TarEntry[]): string[] => entries.filter((e) => e.type === '0').map((e) => e.name).sort();

// Everything a run must leave as it was: stash list, index entries, status,
// refs, the index file's bytes and time, and the object count.
export function gitState(repo: string) {
  const indexPath = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
  const index = existsSync(indexPath) ? statSync(indexPath) : null;
  return {
    stash: git(repo, ['stash', 'list']),
    stage: git(repo, ['ls-files', '--stage']),
    status: git(repo, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all']),
    refs: git(repo, ['show-ref']),
    indexBytes: index ? readFileSync(indexPath).toString('base64') : null,
    indexTime: index ? index.mtimeMs : null,
    objects: git(repo, ['count-objects', '-v']),
  };
}

// The test repo configuration with other commands (the object form, say) and extra keys.
export const withCommands = (commands: unknown, extra: Record<string, unknown> = {}) => ({ ...baseConfig, ...extra, commands });

export const baseConfig = {
  dockerfile: 'test/Dockerfile',
  commands: { test: ['node', 'test/run.mjs'] },
};

// Start `count` runs together; resolve with their results and the progress
// lines each printed. Their containers run until every run holds a slot or one
// waits for a slot (ATH-36), so the runs overlap however slow the runner is.
export async function together(t: TestContext, count: number, { prefix = uniquePrefix() }: { prefix?: string } = {}): Promise<{ results: RunResult[]; progress: string[][]; docker: ReturnType<typeof fake> }> {
  const repo = makeRepo(t, { athanor: baseConfig });
  const release = join(tempDir(t, 'athanor-hold-'), 'release');
  const docker = fake(t, { run: { holdUntil: release } });
  const progress: string[][] = Array.from({ length: count }, () => []);
  const pending = Promise.all(progress.map((lines) =>
    run({ cwd: repo, docker: docker.docker, prefix, onProgress: (l) => lines.push(l) })));
  await until('every run to hold a slot, or one to wait', () => callsOf(docker.calls(), 'run').length === count || progress.some(waited));
  writeFileSync(release, '');
  return { results: await pending, progress, docker };
}

export const waited = (lines: string[]): boolean => lines.some((l) => /waiting for a free run slot/.test(l));

// A fake run plan whose container runs until it is stopped: the file it waits for is never written.
export const heldOpen = (): { holdUntil: string } => ({ holdUntil: join(tmpdir(), `athanor-never-${randomBytes(8).toString('hex')}`) });
