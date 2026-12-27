// The docker tier: real Docker with a small Alpine fixture. Every test uses its
// own state folder and name prefix, so no live session's slots are touched.
// One top-level test per acceptance claim.
import { test, after } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, status, serve } from '#dist/index.js';
import type { RunOptions, ServeOptions, Serving } from '#dist/index.js';
import { ask } from '#dist/slots.js';
import { said, makeRepo, isolate, uniquePrefix, collector, cli, tempDir, bin } from '../helpers.ts';
import { until, comes, bounded } from '../wait.ts';

const driver = join(dirname(fileURLToPath(import.meta.url)), 'driver.ts');
const FIXTURE = {
  'test/Dockerfile': 'FROM alpine:3.20\nRUN apk add --no-cache git\n',
};
const config = { dockerfile: 'test/Dockerfile', commands: { test: ['sh', '-c', 'echo fixture-ok'] } };
const builtTags = new Set<string>();
after(() => {
  for (const tag of builtTags) bounded('docker', ['rmi', '-f', tag], { shell: false });
});

function fixtureRepo(t: TestContext, files: Record<string, string> = {}) {
  return makeRepo(t, { athanor: config, files: { ...FIXTURE, ...files } });
}

async function runReal(t: TestContext, repo: string, extra: RunOptions = {}) {
  const stdout = collector();
  const stderr = collector();
  const result = await run({ cwd: repo, prefix: extra.prefix ?? uniquePrefix(), stdout, stderr, ...extra });
  if (result.image?.tag) builtTags.add(result.image.tag);
  return { result, stdout: stdout.text(), stderr: stderr.text() };
}

function docker(args: string[]) {
  return bounded('docker', args, { encoding: 'utf8', shell: false });
}

function runningCount(prefix: string) {
  const r = docker(['ps', '--filter', `name=^${prefix}-slot-`, '--format', '{{.Names}}']);
  return r.stdout.split('\n').filter(Boolean).length;
}

function startDriver(options: Record<string, unknown>) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', driver, JSON.stringify(options)], { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, out, err })));
  return { child, done, err: () => err };
}

test('C1 a run builds the image, runs the command, streams output and exits with its code', async (t) => {
  isolate(t);
  const repo = fixtureRepo(t);
  const pass = await runReal(t, repo);
  assert.equal(pass.result.outcome, 'pass', JSON.stringify(pass.result) + pass.stderr);
  assert.equal(pass.stdout, 'fixture-ok\n');
  const fail = await runReal(t, repo, { command: ['sh', '-c', 'echo failing >&2; exit 3'] });
  assert.equal(fail.result.outcome, 'fail');
  assert.equal(fail.result.exitCode, 3);
  assert.match(fail.stderr, /failing/);
});

test('J9 a repo with only athanor.json (no package.json) runs its command and passes', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { packageJson: false, files: { ...FIXTURE, 'athanor.json': JSON.stringify(config) } });
  const { result, stdout, stderr } = await runReal(t, repo);
  assert.equal(result.outcome, 'pass', JSON.stringify(result) + stderr);
  assert.equal(stdout, 'fixture-ok\n');
});

test('C2 a warm run makes no build', async (t) => {
  isolate(t);
  const repo = fixtureRepo(t);
  await runReal(t, repo);
  const warm = await runReal(t, repo);
  assert.equal(warm.result.image!.built, false);
});

test('C4 an uncommitted edit reaches the container', async (t) => {
  isolate(t);
  const repo = fixtureRepo(t, { 'a.txt': 'committed\n' });
  writeFileSync(join(repo, 'a.txt'), 'edited\n');
  const r = await runReal(t, repo, { command: ['cat', 'a.txt'] });
  assert.equal(r.result.outcome, 'pass', r.stderr);
  assert.equal(r.stdout, 'edited\n');
});

test('C7 U6 the container gets the memory, CPU, process and privilege limits', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const repo = fixtureRepo(t);
  // The container runs until the test has looked at it, then the run is stopped.
  const stop = new AbortController();
  const pending = runReal(t, repo, { prefix, command: ['sleep', '600'], signal: stop.signal });
  const name = `${prefix}-slot-1`;
  let inspected: any;
  await until('the container to start', () => {
    const r = docker(['inspect', '--format', '{{json .HostConfig}}', name]);
    if (r.status === 0) inspected = JSON.parse(r.stdout);
    return r.status === 0;
  });
  stop.abort();
  await pending;
  assert.equal(inspected.Memory, 2 * 1024 ** 3);
  assert.equal(inspected.MemorySwap, 2 * 1024 ** 3);
  assert.equal(inspected.NanoCpus, 0, 'no CPU limit unless one is configured');
  assert.equal(inspected.PidsLimit, 1024);
  assert.ok(inspected.SecurityOpt.includes('no-new-privileges'));
  assert.equal(inspected.NetworkMode, 'bridge');
  assert.deepEqual(inspected.Binds ?? [], []);
});

test('RN2 two runs at once listen on the same port, and each gets only what is sent to its own', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const repo = fixtureRepo(t);
  // nc ends the run with an error when it can't take the port.
  const command = ['nc', '-l', '-p', '8080'];
  // A failure below stops both runs, so neither waits for its time limit.
  const stop = new AbortController();
  t.after(() => stop.abort());
  const pending = [1, 2].map(() => runReal(t, repo, { prefix, command, signal: stop.signal }));
  const names = [1, 2].map((slot) => `${prefix}-slot-${slot}`);
  // Nothing is sent until both listen, so the two runs hold the port together.
  // 1F90 is 8080, and 0A is a listening socket.
  await until('both runs to listen on port 8080', () => names.every((name) =>
    /:1F90 \S+ 0A /.test(docker(['exec', name, 'cat', '/proc/net/tcp', '/proc/net/tcp6']).stdout)));
  for (const name of names) {
    // The sender is a container of its own on the run's network, so the run ending
    // when the words arrive can't kill it. The words are in a file first, so nc has
    // them when it connects.
    const image = docker(['inspect', '--format', '{{.Image}}', name]).stdout.trim();
    const sent = docker(['run', '--rm', '--network', `container:${name}`, image, 'sh', '-c', 'echo "$1" > /tmp/sent && nc 127.0.0.1 8080 < /tmp/sent', 'sh', name]);
    assert.equal(sent.status, 0, sent.stderr);
  }
  const runs = await Promise.all(pending);
  for (const r of runs) {
    assert.equal(r.result.outcome, 'pass', JSON.stringify(r.result) + r.stderr);
    assert.equal(r.stdout, `${prefix}-slot-${r.result.slot}\n`);
  }
});

test('WH8 a real container carries the run\'s labels, and status reads them back', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const repo = fixtureRepo(t);
  // The container runs until the test has looked at it, then the run is stopped.
  const stop = new AbortController();
  const pending = runReal(t, repo, { prefix, command: ['sleep', '600'], owner: 'lead-1', signal: stop.signal });
  const name = `${prefix}-slot-1`;
  let labels: Record<string, string> = {};
  // Inspect answers once the container exists, which can be before it runs; status
  // is read once Docker says it is running.
  await until('the container to run', () => {
    const r = docker(['inspect', '--format', '{{.State.Running}} {{json .Config.Labels}}', name]);
    if (r.status !== 0 || !r.stdout.startsWith('true ')) return false;
    labels = JSON.parse(r.stdout.slice('true '.length)) ?? {};
    return true;
  });
  const s = await status({ prefix });
  stop.abort();
  await pending;
  const own = Object.fromEntries(Object.entries(labels).filter(([k]) => k.startsWith('athanor.')));
  assert.deepEqual(Object.keys(own).sort(), ['athanor.owner', 'athanor.repo', 'athanor.run', 'athanor.slot', 'athanor.started']);
  assert.equal(own['athanor.owner'], 'lead-1');
  assert.match(own['athanor.run']!, /^[0-9a-f]{16}$/);
  const listed = s.containers.find((c) => c.name === name);
  assert.equal(listed?.owner, 'lead-1');
  assert.equal(listed?.running, true);
});

test('C8 with the default limit, three runs never have more than two containers at once', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const repo = fixtureRepo(t);
  await runReal(t, repo); // build first, so all three start together
  const progress: string[][] = [[], [], []];
  let midStatus;
  const runs = progress.map((lines) => runReal(t, repo, { prefix, command: ['sleep', '3'], onProgress: (l) => lines.push(l) }));
  await until('two containers to run', () => runningCount(prefix) === 2);
  midStatus = await status({ prefix });
  const results = await Promise.all(runs);
  assert.equal(progress.filter((l) => l.some((x) => /waiting for a free run slot/.test(x))).length, 1);
  assert.ok(results.every((r) => r.result.outcome === 'pass'));
  assert.equal(midStatus.slots.filter((s) => s.pid !== undefined).length, 2, 'status sees both holders');
  assert.equal(midStatus.containers.length, 2);
});

test('K2 the container bounding and effective capability sets are exactly the six', async (t) => {
  isolate(t);
  const repo = fixtureRepo(t);
  const r = await runReal(t, repo, { command: ['grep', '^Cap', '/proc/self/status'] });
  assert.equal(r.result.outcome, 'pass', JSON.stringify(r.result) + r.stderr);
  const mask = (name: string) => BigInt(`0x${new RegExp(`^${name}:\\s*([0-9a-f]+)$`, 'm').exec(r.stdout)![1]}`);
  // CHOWN 0, DAC_OVERRIDE 1, FOWNER 3, KILL 5, SETGID 6, SETUID 7.
  assert.equal(mask('CapBnd'), 0xebn);
  assert.equal(mask('CapEff'), 0xebn);
});

test('RN7 RN8 a network, memory and dropped capability given as Docker options take effect, and athanor\'s own label and grace limit hold', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  // Prints what the container got, then waits, so its labels can be read; the test then stops the run.
  const script = 'echo "grace $ATHANOR_GRACE_LIMIT"; grep ^CapEff /proc/self/status; echo ready; sleep 600';
  const stop = new AbortController();
  t.after(() => stop.abort());
  const stdout = collector();
  const pending = runReal(t, fixtureRepo(t), {
    prefix, signal: stop.signal, stdout, command: ['sh', '-c', script],
    dockerOptions: ['--network=none', '--memory=3g', '--cap-drop=CHOWN', '--env=ATHANOR_GRACE_LIMIT=1', '--label=athanor.slot=9', '--label=mine=1'],
  });
  await until('the test to print', () => stdout.text().includes('ready'));
  const seen = JSON.parse(docker(['inspect', '--format', '{{json .}}', `${prefix}-slot-1`]).stdout);
  stop.abort();
  await pending;
  assert.match(stdout.text(), /^grace 1860\n/);
  assert.equal(seen.HostConfig.NetworkMode, 'none');
  assert.equal(BigInt(`0x${/CapEff:\s*([0-9a-f]+)/.exec(stdout.text())![1]}`), 0xean, 'the six but CHOWN');
  assert.equal(seen.HostConfig.Memory, 3 * 1024 ** 3);
  assert.equal(seen.HostConfig.MemorySwap, 3 * 1024 ** 3);
  assert.equal(seen.Config.Labels['athanor.slot'], '1');
  assert.equal(seen.Config.Labels.mine, '1');
});

test('K4 a test that switches user is still ended by the in-container time limit after the caller is hard-killed', async (t) => {
  const home = isolate(t);
  const dockerfile = 'FROM alpine:3.20\nRUN apk add --no-cache git su-exec\n';
  const repo = makeRepo(t, { athanor: config, files: { 'test/Dockerfile': dockerfile } });
  await runReal(t, repo);
  const prefix = uniquePrefix();
  t.after(() => { docker(['rm', '-f', `${prefix}-slot-1`]); });
  // The orphan case of C11 with a test that switched user: keep the timings in step with it.
  const killed = startDriver({ cwd: repo, prefix, home, command: ['su-exec', '1000', 'sleep', '600'], timeLimitSeconds: 3, graceSeconds: 2 });
  await until('the container to start', () => runningCount(prefix) === 1);
  killed.child.kill('SIGKILL');
  await killed.done;
  await until('the orphan to end itself, far short of the sleep', () => runningCount(prefix) === 0);
});

test('C10 a hard-killed caller frees its slot, and the next run removes the old container first', async (t) => {
  const home = isolate(t);
  const prefix = uniquePrefix();
  const repo = fixtureRepo(t);
  await runReal(t, repo);
  const killed = startDriver({ cwd: repo, prefix, home, maxRuns: 1, command: ['sleep', '60'] });
  await until('the first container', () => runningCount(prefix) === 1);
  killed.child.kill('SIGKILL');
  await killed.done;
  assert.equal((await ask(prefix, 1)).held, false, 'the slot is free after the hard kill');
  assert.equal(runningCount(prefix), 1, 'the orphan is still running');
  const s = await status({ prefix });
  assert.equal(s.containers[0].orphan, true);

  process.env.ATHANOR_MAX_RUNS = '1';
  const next = await runReal(t, repo, { prefix, command: ['echo', 'next'] });
  assert.equal(next.result.outcome, 'pass', next.stderr);
  assert.equal(next.result.slot, 1);
  assert.equal(runningCount(prefix), 0);
});

test('C11 the time limit ends a run with 124, and a hard-killed caller\'s container ends by itself', async (t) => {
  const home = isolate(t);
  const repo = fixtureRepo(t);
  await runReal(t, repo);
  const prefix = uniquePrefix();
  const timed = await runReal(t, repo, { prefix, command: ['sleep', '60'], timeLimitSeconds: 3, graceSeconds: 2 });
  assert.equal(timed.result.outcome, 'timeout');
  assert.equal(timed.result.exitCode, 124);
  assert.equal(docker(['ps', '-a', '--filter', `name=^${prefix}-slot-`, '-q']).stdout.trim(), '', 'the container is gone');

  const prefix2 = uniquePrefix();
  const killed = startDriver({ cwd: repo, prefix: prefix2, home, command: ['sleep', '600'], timeLimitSeconds: 3, graceSeconds: 2 });
  await until('the container to start', () => runningCount(prefix2) === 1);
  killed.child.kill('SIGKILL');
  await killed.done;
  // The sleep is longer than the wait's limit, so only the in-container timer ends it in time.
  await until('the orphan to end itself, far short of the sleep', () => runningCount(prefix2) === 0);
  docker(['rm', '-f', `${prefix2}-slot-1`]);
});

test('C12 Ctrl-C to the CLI removes the container, frees the slot and exits 130 promptly', { skip: process.platform === 'win32' ? 'a test cannot send Ctrl-C to a child process on Windows; the manual check in C22 covers it' : false }, async (t) => {
  // The CLI has no prefix option, so this uses athanor's real slot names; CI runs it on Linux with no other caller.
  const home = isolate(t);
  const repo = fixtureRepo(t);
  await runReal(t, repo);
  const child = spawn(process.execPath, [bin, 'run', '--json', '--', 'sleep', '600'], { cwd: repo, env: { ...process.env, ATHANOR_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let out = '';
  let err = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (err += c));
  const done = new Promise((resolve) => child.on('close', (code) => resolve(code)));
  await until('the container to start', () => runningCount('athanor') >= 1);
  child.kill('SIGINT');
  // The sleep is longer than the wait's limit, so only the interrupt ends it in time.
  const code = await comes('the CLI to exit after the interrupt', done);
  assert.equal(code, 130, err);
  assert.equal(JSON.parse(out).outcome, 'interrupted');
  const slot = JSON.parse(out).slot;
  assert.equal(docker(['ps', '-a', '--filter', `name=^athanor-slot-${slot}$`, '-q']).stdout.trim(), '');
  assert.equal((await ask('athanor', slot)).held, false);
});

test('C25 a failing tar in the container ends the run as error before the test starts', async (t) => {
  isolate(t);
  // An image whose tar always fails, so the boot script must stop before its marker.
  const dockerfile = [
    'FROM alpine:3.20',
    "RUN printf '#!/bin/sh\\nexit 1\\n' > /usr/local/bin/tar && chmod +x /usr/local/bin/tar",
    '',
  ].join('\n');
  const repo = makeRepo(t, { athanor: config, files: { 'test/Dockerfile': dockerfile } });
  const r = await runReal(t, repo, { command: ['echo', 'should-not-run'] });
  assert.equal(r.result.outcome, 'error', JSON.stringify(r.result) + r.stderr);
  assert.equal(r.result.exitCode, 125);
  assert.equal(r.stdout.includes('should-not-run'), false);
});

test('C15 with --json, stdout holds exactly one JSON object and everything else goes to stderr', async (t) => {
  const home = tempDir(t, 'athanor-home-');
  const repo = fixtureRepo(t);
  const r = await cli(['run', '--json', '--', 'sh', '-c', 'echo to-stdout; echo to-stderr >&2'], { cwd: repo, env: { ATHANOR_HOME: home } });
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1, r.stdout);
  const result = JSON.parse(lines[0]);
  if (result.image?.tag) builtTags.add(result.image.tag);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(Object.keys(result).sort(), ['exitCode', 'image', 'outcome', 'ranMs', 'schema', 'slot', 'snapshot', 'untrackedLeftOut', 'waitedMs']);
  assert.equal(result.schema, 1);
  assert.equal(result.outcome, 'pass');
  assert.equal(typeof result.snapshot.id, 'string');
  assert.equal(result.snapshot.untracked, false);
  assert.match(r.stderr, /to-stdout/);
  assert.match(r.stderr, /to-stderr/);

  const failing = await cli(['run', '--json', '--', 'sh', '-c', 'exit 3'], { cwd: repo, env: { ATHANOR_HOME: home } });
  assert.equal(failing.code, 3, failing.stderr);
  assert.equal(JSON.parse(failing.stdout).outcome, 'fail');

  const s = await cli(['status', '--json'], { cwd: repo, env: { ATHANOR_HOME: home } });
  assert.equal(s.code, 0);
  assert.deepEqual(Object.keys(JSON.parse(s.stdout)).sort(), ['containers', 'limit', 'limitSource', 'runs', 'schema', 'serverContainers', 'serverLimit', 'serverLimitSource', 'servers', 'slots']);
  const p = await cli(['prune', '--json', '--dry-run'], { cwd: repo, env: { ATHANOR_HOME: home } });
  assert.equal(p.code, 0);
  assert.deepEqual(Object.keys(JSON.parse(p.stdout)).sort(), ['dryRun', 'kept', 'removed', 'schema']);
});

test('M16 outputs come out of a real container: files land, a hard link lands as a file, a symbolic link is skipped, a missing output is named', async (t) => {
  isolate(t);
  const long = `out/${'d'.repeat(40)}/${'e'.repeat(40)}/${'f'.repeat(40)}.txt`;
  const script = [
    `mkdir -p out/sub out2/sub "$(dirname ${long})"`,
    'echo deep > out2/sub/a.txt',
    'ln out2/sub/a.txt out2/sub/b.txt',
    `echo '{"ok":true}' > out/report.json`,
    'echo nested > out/sub/a.txt',
    `echo long > ${long}`,
    'ln out/sub/a.txt out/sub/b.txt',
    'ln -s /etc/passwd out/link',
  ].join('; ');
  const repo = makeRepo(t, {
    athanor: { ...config, commands: { test: ['true'], report: { argv: ['sh', '-c', script], outputs: ['out', 'out2/sub', 'absent'] } } },
    files: FIXTURE,
  });
  const dir = join(tempDir(t, 'athanor-out-'), 'report');
  const prefix = uniquePrefix();
  const { result, stderr } = await runReal(t, repo, { name: 'report', output: dir, prefix });
  assert.equal(result.outcome, 'pass', JSON.stringify(result) + stderr);
  assert.equal(readFileSync(join(dir, 'out', 'report.json'), 'utf8'), '{"ok":true}\n');
  assert.equal(readFileSync(join(dir, 'out', 'sub', 'a.txt'), 'utf8'), 'nested\n');
  assert.equal(readFileSync(join(dir, ...long.split('/')), 'utf8'), 'long\n');
  assert.equal(readFileSync(join(dir, 'out', 'sub', 'b.txt'), 'utf8'), 'nested\n');
  for (const name of ['a.txt', 'b.txt']) assert.equal(readFileSync(join(dir, 'out2', 'sub', name), 'utf8'), 'deep\n');
  assert.equal(existsSync(join(dir, 'out', 'link')), false, 'the link is skipped');
  assert.deepEqual(result.outputs, { dir, files: 6, bytes: 12 + 7 + 7 + 5 + 5 + 5, skipped: 1, missing: ['absent'] });
  const left = docker(['ps', '-a', '--filter', `name=^${prefix}-slot-`, '--format', '{{.Names}}']);
  assert.equal(left.stdout.trim(), '', 'no athanor container is left');
});

test('N6 a command\'s own process limit, under a raised ceiling, reaches the container', async (t) => {
  const home = isolate(t);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ maxProcesses: 2048 }));
  const prefix = uniquePrefix();
  const repo = makeRepo(t, {
    athanor: { ...config, commands: { test: ['true'], mutation: { argv: ['sleep', '600'], processes: 2048 } } },
    files: FIXTURE,
  });
  // The container runs until the test has looked at it, then the run is stopped.
  const stop = new AbortController();
  const pending = runReal(t, repo, { prefix, name: 'mutation', signal: stop.signal });
  let inspected: any;
  await until('the container to start', () => {
    const r = docker(['inspect', '--format', '{{json .HostConfig}}', `${prefix}-slot-1`]);
    if (r.status === 0) inspected = JSON.parse(r.stdout);
    return r.status === 0;
  });
  stop.abort();
  const { result } = await pending;
  assert.equal(result.outcome, 'interrupted', JSON.stringify(result));
  assert.equal(inspected.PidsLimit, 2048);
});

test('N9 a test that hits its process limit ends as its own failure, not memory or error', async (t) => {
  isolate(t);
  // The inner shell keeps each sleep alive, so the processes add up, and it
  // ends at the first start that fails; the outer shell maps that to exit 3.
  const inner = 'i=0; while [ $i -lt 200 ]; do sleep 60 & i=$((i+1)); done; wait';
  const repo = makeRepo(t, {
    athanor: { ...config, commands: { test: ['true'], forks: { argv: ['sh', '-c', `sh -c '${inner}' || exit 3`], processes: 64, timeoutMinutes: 5 } } },
    files: FIXTURE,
  });
  const { result, stdout, stderr } = await runReal(t, repo, { name: 'forks' });
  assert.equal(result.outcome, 'fail', stdout + stderr);
  assert.equal(result.exitCode, 3, stdout + stderr);
});

// A fixture repo with history for the base claims (issue 70): c0, then c1 (mb,
// the merge base); main moves on to b1 and b2 (origin/main), and topic (checked
// out) to t1. mb has a parent that is not carried, so the shallow list is not
// empty.
function baseRepo(t: TestContext, commands: Record<string, unknown>, files: Record<string, string> = {}) {
  const repo = makeRepo(t, { athanor: { ...config, commands: { ...config.commands, ...commands } }, files: { ...FIXTURE, ...files } });
  const g = (args: string[]) => bounded('git', args, { cwd: repo, encoding: 'utf8', shell: false }).stdout.trim();
  // A null text commits the file as it stands.
  const commit = (file: string, text: string | null = `${file}\n`) => {
    if (text !== null) writeFileSync(join(repo, file), text);
    g(['add', '--', file]);
    g(['commit', '-q', '-m', file]);
    return g(['rev-parse', 'HEAD']);
  };
  const mb = commit('c1.txt');
  commit('b1.txt');
  const b2 = commit('b2.txt');
  g(['update-ref', 'refs/remotes/origin/main', b2]);
  g(['checkout', '-q', '-b', 'topic', mb]);
  const t1 = commit('t1.txt');
  return { repo, g, commit, mb, b2, t1 };
}

const inside = [
  'echo "mb=$(git merge-base origin/main HEAD)"',
  'echo "parent=$(git rev-parse HEAD^)"',
  'echo "head=$(git rev-parse HEAD)"',
  'echo "tree=$(git rev-parse HEAD^{tree})"',
  'echo "branch=$(git branch --show-current)"',
  'echo "remotes=$(git remote | wc -l)"',
  'echo "cfg=$(git config --local --get athanor.test || echo none)"',
  'if [ -e .athanor-base ] || [ -e "$HOME/.athanor-base" ]; then echo left=yes; else echo left=no; fi',
  'if [ -s .git/shallow ]; then echo shallow=yes; else echo shallow=no; fi',
  'if git fsck --connectivity-only --no-dangling >/dev/null 2>&1; then echo fsck=ok; else echo fsck=bad; fi',
].join('; ');
const field = (out: string, key: string): string | undefined => out.split('\n').find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1).trim();

test('B10 inside a real container a base gives the host\'s merge base, on the host\'s HEAD, with none of the host\'s git settings', async (t) => {
  isolate(t);
  const { repo, g, commit, mb } = baseRepo(t, { inside: { argv: ['sh', '-c', inside], base: 'origin/main' } });
  g(['config', 'athanor.test', 'host-value']);
  g(['remote', 'add', 'other', 'https://example.invalid/x.git']);
  writeFileSync(join(repo, 't1.txt'), 'edited\n');
  const dirty = await runReal(t, repo, { name: 'inside' });
  assert.equal(dirty.result.outcome, 'pass', dirty.stderr);
  assert.equal(field(dirty.stdout, 'mb'), mb, 'the host\'s merge base');
  assert.equal(field(dirty.stdout, 'parent'), g(['rev-parse', 'HEAD']), 'the snapshot sits on the host\'s HEAD');
  assert.equal(field(dirty.stdout, 'branch'), 'athanor');
  assert.equal(field(dirty.stdout, 'remotes'), '0', 'no remote');
  assert.equal(field(dirty.stdout, 'cfg'), 'none', 'no key from the host repo\'s config');
  assert.equal(field(dirty.stdout, 'left'), 'no', 'the carried folder is gone');
  assert.equal(field(dirty.stdout, 'shallow'), 'yes', 'the merge base\'s parent is listed shallow');
  assert.equal(field(dirty.stdout, 'fsck'), 'ok', 'a clean connectivity check inside');

  g(['checkout', '-q', '--', 't1.txt']);
  writeFileSync(join(repo, '.gitignore'), 'ignored.txt\n');
  writeFileSync(join(repo, 'ignored.txt'), 'kept\n');
  g(['add', '-f', '.gitignore', 'ignored.txt']);
  g(['commit', '-q', '-m', 'ignored']);
  const clean = await runReal(t, repo, { name: 'inside' });
  assert.equal(clean.result.outcome, 'pass', clean.stderr);
  assert.equal(field(clean.stdout, 'head'), g(['rev-parse', 'HEAD']), 'a clean tree leaves HEAD at the host\'s HEAD');

  // An old file time, so git trusts the index and the snapshot is HEAD, with the
  // file's CRLF bytes in its tree. A file as new as the index would be read again
  // and stored with LF, and the case would show nothing (ATH-4).
  writeFileSync(join(repo, 'crlf.txt'), 'a\r\nb\r\n');
  utimesSync(join(repo, 'crlf.txt'), new Date(2020, 0), new Date(2020, 0));
  commit('crlf.txt', null);
  commit('.gitattributes', '* text\n');
  const crlf = await runReal(t, repo, { name: 'inside' });
  assert.equal(crlf.result.outcome, 'pass', `a file whose bytes and attributes disagree does not end the boot: ${crlf.stderr}`);
  assert.equal(field(crlf.stdout, 'mb'), mb);
  assert.equal(crlf.result.snapshot!.id, g(['rev-parse', 'HEAD']), 'the fixture\'s snapshot is HEAD');
  assert.equal(field(crlf.stdout, 'tree'), g(['rev-parse', 'HEAD^{tree}']), 'the boot adds no other bytes on top');
});

test('B10 with a base the time limit and copy-out work as without one', async (t) => {
  isolate(t);
  const { repo } = baseRepo(t, {
    slow: { argv: ['sleep', '60'], base: 'origin/main' },
    writes: { argv: ['sh', '-c', 'echo made > out.txt'], base: 'origin/main', outputs: ['out.txt'] },
  });
  const slow = await runReal(t, repo, { name: 'slow', timeLimitSeconds: 3 });
  assert.equal(slow.result.outcome, 'timeout', slow.stderr);
  assert.equal(slow.result.exitCode, 124);
  const target = join(tempDir(t, 'athanor-out-'), 'copied');
  const writes = await runReal(t, repo, { name: 'writes', output: target });
  assert.equal(writes.result.outcome, 'pass', writes.stderr);
  assert.equal(readFileSync(join(target, 'out.txt'), 'utf8'), 'made\n');
});

// ATH-10: the base boot script's ref updates write reflog entries. With no
// identity, git looks up the container's host name for an email, and where no
// DNS server answers that waits 5 s each time. So every entry must carry athanor's own
// identity (ATH-36: the count of work, not a time).
test('GI1 every reflog entry a run with a base writes carries athanor\'s identity', async (t) => {
  isolate(t);
  const reflog = 'for r in HEAD $(git for-each-ref --format="%(refname)"); do git log -g --format=%gE "$r" -- 2>/dev/null; done';
  const { repo } = baseRepo(t, { based: { argv: ['sh', '-c', reflog], base: 'origin/main' } });
  const r = await runReal(t, repo, { name: 'based' });
  assert.equal(r.result.outcome, 'pass', r.stderr);
  const emails = r.stdout.split('\n').filter(Boolean);
  assert.ok(emails.length > 0, 'the boot script wrote reflog entries');
  assert.deepEqual([...new Set(emails)], ['athanor@localhost'], r.stdout);
});

test('B11 a check that compares with the base fails without a version bump and passes with one, as on the host', async (t) => {
  isolate(t);
  // grimoire's five git calls, in sh: merge-base, rev-parse, diff, and show at
  // the merge base and at the base's tip.
  const check = [
    'mb=$(git merge-base origin/main HEAD) || { echo "cannot resolve origin/main"; exit 2; }',
    'git rev-parse HEAD >/dev/null',
    'touched=$(git diff --name-only "$mb..HEAD" -- skills)',
    '[ -z "$touched" ] && { echo "nothing to release"; exit 0; }',
    'version() { sed -n \'s/.*"version": *"\\([^"]*\\)".*/\\1/p\'; }',
    'was=$(git show "$mb:plugin.json" | version)',
    'tip=$(git show origin/main:plugin.json | version)',
    'now=$(version < plugin.json)',
    '[ "$was" = "$now" ] && { echo "version is still $now"; exit 1; }',
    '[ "$tip" = "$now" ] && { echo "origin/main is already at $now"; exit 1; }',
    'echo "bumped to $now"',
  ].join('\n');
  const { repo, g, commit } = baseRepo(t, { check: { argv: ['sh', '-c', check], base: 'origin/main' } }, { 'plugin.json': '{ "version": "1.0.0" }\n' });
  mkdirSync(join(repo, 'skills'), { recursive: true });
  commit('skills/a.md');
  // The host's answer to the same question, from the host's own git.
  const hostSays = (): boolean => {
    const mb = g(['merge-base', 'origin/main', 'HEAD']);
    const was = g(['show', `${mb}:plugin.json`]).match(/"version": *"([^"]*)"/)![1];
    const now = readFileSync(join(repo, 'plugin.json'), 'utf8').match(/"version": *"([^"]*)"/)![1];
    return was !== now;
  };
  const unbumped = await runReal(t, repo, { name: 'check' });
  assert.equal(hostSays(), false);
  assert.equal(unbumped.result.outcome, 'fail', unbumped.stdout + unbumped.stderr);
  assert.match(unbumped.stdout, /version is still 1\.0\.0/);
  commit('plugin.json', '{ "version": "1.1.0" }\n');
  const bumped = await runReal(t, repo, { name: 'check' });
  assert.equal(hostSays(), true);
  assert.equal(bumped.result.outcome, 'pass', bumped.stdout + bumped.stderr);
  assert.match(bumped.stdout, /bumped to 1\.1\.0/);
});

test('B12 an image without git ends a run with a base as error, and runs without one as before', async (t) => {
  isolate(t);
  const { repo } = baseRepo(t, { check: { argv: ['true'], base: 'origin/main' } }, { 'test/Dockerfile': 'FROM alpine:3.20\n' });
  const withBase = await runReal(t, repo, { name: 'check' });
  assert.equal(withBase.result.outcome, 'error', withBase.stderr);
  assert.equal(withBase.result.exitCode, 125);
  assert.match(said(withBase.result), /A run with a base also needs git in the image, 2\.29 or later for a sha256 repo/);
  const without = await runReal(t, repo, { name: 'test' });
  assert.equal(without.result.outcome, 'pass', without.stderr);
});

// ---- athanor serve (issue 35) ------------------------------------------------

const SERVE_DOCKERFILE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'serve', 'Dockerfile'), 'utf8');
// The server tries to write a file in the tree and one in cache, records both
// results in cache/result, then serves the working folder.
const SERVE_SCRIPT = '( echo x > tree-probe ) 2>/dev/null && t=wrote || t=refused; ( echo y > cache/probe ) 2>/dev/null && c=wrote || c=refused; printf "tree=%s cache=%s" $t $c > cache/result; exec httpd -f -p 8080 -h .';

function serveRepo(t: TestContext, { dockerfile = SERVE_DOCKERFILE, writable = ['cache'] }: { dockerfile?: string; writable?: string[] } = {}) {
  const repo = makeRepo(t, {
    athanor: {
      dockerfile: 'test/Dockerfile', commands: { test: ['true'] },
      servers: { site: { argv: ['sh', '-c', SERVE_SCRIPT], port: 8080, writable, memory: '256m' } },
    },
    files: { 'test/Dockerfile': dockerfile, 'page.txt': 'v1', 'cache/host.txt': 'host' },
  });
  // mkdtemp makes the folder 0700 for this user. The bind mount keeps that, so the
  // image's own user (uid 1000) could not enter it on Linux.
  chmodSync(repo, 0o755);
  return repo;
}

function serveReal(t: TestContext, repo: string, extra: Partial<ServeOptions> = {}) {
  const controller = new AbortController();
  const prefix = extra.prefix ?? uniquePrefix();
  let serving: Serving | undefined;
  const stderr = collector();
  const result = serve({
    cwd: repo, name: 'site', prefix, signal: controller.signal, onServing: (s) => { serving = s; }, stderr, ...extra,
  });
  let ended: { outcome: string; message?: string } | undefined;
  void result.then((r) => { ended = r; if (r.image?.tag) builtTags.add(r.image.tag); });
  t.after(async () => { controller.abort(); await result; });
  // Waits until the server is serving. If serve ends first, fails with its message.
  const ready = async (what: string) => {
    await until(what, () => serving || ended);
    if (!serving) throw new Error(`serve ended before ${what}: ${ended?.outcome}: ${ended?.message}; stderr: ${stderr.text()}`);
    return serving;
  };
  return { result, prefix, stop: () => controller.abort(), serving: () => serving, ready };
}

// GET a url, trying again until it answers.
async function get(url: string): Promise<{ status: number; text: string }> {
  let got: { status: number; text: string } | undefined;
  await until(`an answer from ${url}`, async () => {
    try {
      const res = await fetch(url);
      got = { status: res.status, text: await res.text() };
    } catch {
      // Not answering yet.
    }
    return got !== undefined;
  });
  return got!;
}

const serverContainers = (prefix: string) => docker(['ps', '-a', '--filter', `name=^${prefix}-server-`, '--format', '{{.Names}}']).stdout.split('\n').filter(Boolean);
const volumes = () => new Set(docker(['volume', 'ls', '-q']).stdout.split('\n').filter(Boolean));

test('E11 A real server: two at once on 127.0.0.1, a read-only tree, a writable volume from the image, cleaned up', async (t) => {
  isolate(t);
  const repo = serveRepo(t);
  const volumesBefore = volumes();
  const prefix = uniquePrefix();
  const a = serveReal(t, repo, { prefix });
  await a.ready('the first server');
  const b = serveReal(t, repo, { prefix });
  await b.ready('the second server');
  const [sa, sb] = [a.serving()!, b.serving()!];
  assert.notEqual(sa.port, sb.port);
  assert.notEqual(sa.lock, sb.lock);
  for (const s of [sa, sb]) {
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.deepEqual(await get(`${s.url}page.txt`), { status: 200, text: 'v1' });
  }

  await t.test('the tree is read-only, the writable folder is a volume of the image\'s content', async () => {
    assert.equal((await get(`${sa.url}cache/result`)).text, 'tree=refused cache=wrote');
    assert.equal((await get(`${sa.url}cache/seed.txt`)).text.trim(), 'from-image');
    assert.equal((await get(`${sa.url}cache/host.txt`)).status, 404);
    assert.deepEqual(readdirSync(join(repo, 'cache')).sort(), ['host.txt']);
    assert.equal(existsSync(join(repo, 'tree-probe')), false);
  });
  await t.test('a host edit shows in the next answer', async () => {
    writeFileSync(join(repo, 'page.txt'), 'v2');
    await until('the edit', async () => (await get(`${sa.url}page.txt`)).text === 'v2');
  });

  a.stop();
  b.stop();
  const [ra, rb] = await Promise.all([a.result, b.result]);
  assert.deepEqual([ra.outcome, rb.outcome], ['stopped', 'stopped']);
  assert.deepEqual(serverContainers(prefix), []);
  assert.deepEqual([...volumes()].filter((v) => !volumesBefore.has(v)), []);
});

test('E11 --port publishes on the host port asked for', async (t) => {
  isolate(t);
  const repo = serveRepo(t);
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const run = serveReal(t, repo, { port });
  await run.ready('the server');
  assert.equal(run.serving()!.port, port);
  assert.equal((await get(`http://127.0.0.1:${port}/page.txt`)).text, 'v1');
  run.stop();
  await run.result;
});

test('E11 a writable folder the image lacks, or one root made before USER, is refused before docker run', async (t) => {
  isolate(t);
  const rows = [
    { name: 'the image lacks it', dockerfile: SERVE_DOCKERFILE, writable: ['cache', 'other'], mkdir: 'other' },
    { name: 'root owns it', dockerfile: SERVE_DOCKERFILE.replace('USER app', 'RUN mkdir -p /home/app/work/rootcache\nUSER app'), writable: ['rootcache'], mkdir: 'rootcache' },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      const repo = serveRepo(t, { dockerfile: row.dockerfile, writable: row.writable });
      mkdirSync(join(repo, row.mkdir), { recursive: true });
      const prefix = uniquePrefix();
      const result = await serveReal(t, repo, { prefix }).result;
      assert.equal(result.exitCode, 125, JSON.stringify(result));
      assert.match(said(result), new RegExp(`RUN mkdir -p ${row.mkdir}`));
      assert.deepEqual(serverContainers(prefix), []);
    });
  }
});

test('E17 A server with a person\'s own mount, port, user and network', async (t) => {
  isolate(t);
  const repo = serveRepo(t);
  for (const publish of ['127.0.0.1::8080', '127.0.0.1:18080:8080']) {
    await t.test(`their folder takes the place of the read-only tree, and their port ${publish} is published`, async (t) => {
      const tree = tempDir(t, 'athanor-tree-');
      mkdirSync(join(tree, 'cache'));
      writeFileSync(join(tree, 'page.txt'), 'theirs');
      const run = serveReal(t, repo, { dockerOptions: [`--volume=${tree}:/home/app/work`, `--publish=${publish}`, '--user=root'] });
      const { url } = await run.ready('the server');
      assert.equal((await get(`${url}page.txt`)).text, 'theirs');
      assert.equal((await get(`${url}cache/result`)).text, 'tree=wrote cache=wrote');
      assert.ok(existsSync(join(tree, 'tree-probe')));
      const ports = docker(['port', `${run.prefix}-server-1`, '8080/tcp']).stdout.trim().split('\n');
      assert.equal(new Set(ports).size, publish === '127.0.0.1::8080' ? 1 : 2, ports.join());
      run.stop();
      assert.equal((await run.result).outcome, 'stopped');
    });
  }
  await t.test('on the host\'s network the server answers on its own port', { skip: process.platform !== 'linux' }, async (t) => {
    const run = serveReal(t, repo, { dockerOptions: ['--network=host'] });
    const { url } = await run.ready('the server');
    assert.equal(url, 'http://127.0.0.1:8080/');
    assert.equal((await get(`${url}page.txt`)).text, 'v1');
  });
});

test('E12 After the caller dies: a hard-killed serve leaves nothing after the next serve has started', { skip: process.platform !== 'linux' }, async (t) => {
  const home = isolate(t);
  const repo = serveRepo(t);
  const prefix = uniquePrefix();
  const serveDriver = join(dirname(fileURLToPath(import.meta.url)), 'serve-driver.ts');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', serveDriver, JSON.stringify({ home, cwd: repo, name: 'site', prefix })], { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  t.after(() => child.kill('SIGKILL'));
  await until('the first server', () => out.includes('"url"')).catch((e) => { throw new Error(`${e.message}; driver stdout: ${out}; stderr: ${err}`); });
  child.kill('SIGKILL');
  await new Promise((resolve) => child.on('close', resolve));
  const next = serveReal(t, repo, { prefix });
  await next.ready('the next server');
  assert.equal(serverContainers(prefix).length, 1, 'only the new server is left');
  next.stop();
  await next.result;
  assert.deepEqual(serverContainers(prefix), []);
});

test('OC9 a real build takes configuration-side files, and changing one changes the image tag', async (t) => {
  isolate(t);
  const repo = makeRepo(t);
  const folder = tempDir(t, 'athanor-config-');
  const file = join(folder, 'athanor.json');
  mkdirSync(join(folder, 'image'));
  writeFileSync(join(folder, 'image', 'Dockerfile'), `${FIXTURE['test/Dockerfile']}COPY note /note\n`);
  writeFileSync(join(folder, 'image', 'note'), 'first\n');
  writeFileSync(file, JSON.stringify({ dockerfile: { config: 'image/Dockerfile' }, commands: { test: ['sh', '-c', 'cat /note; stat -c %a /note'] } }));
  const first = await runReal(t, repo, { config: { file, from: 'flag' } });
  assert.equal(first.result.outcome, 'pass', JSON.stringify(first.result) + first.stderr);
  assert.equal(first.stdout, 'first\n644\n');
  const again = await runReal(t, repo, { config: { file, from: 'flag' } });
  assert.equal(again.result.image!.tag, first.result.image!.tag);
  assert.equal(again.result.image!.built, false);
  writeFileSync(join(folder, 'image', 'note'), 'second\n');
  const changed = await runReal(t, repo, { config: { file, from: 'flag' } });
  assert.notEqual(changed.result.image!.tag, first.result.image!.tag);
  assert.equal(changed.stdout, 'second\n644\n');
});

test('MA3 on a real engine post-run clean-up removes stopped orphan athanor containers and old images while leaving non-athanor resources alone', async (t) => {
  const home = isolate(t);
  const repo = fixtureRepo(t);
  const prefix = uniquePrefix();
  const oldHash = randomBytes(16).toString('hex');
  const oldTag = `athanor:${oldHash}`;
  const [orphanSlot, orphanServer, foreign] = [`${prefix}-slot-2`, `${prefix}-server-2`, `${prefix}-foreign`];
  const fixedNow = Date.now();
  writeFileSync(join(home, 'last-prune'), '');
  const warm = await runReal(t, repo, { prefix, now: () => fixedNow });
  assert.equal(warm.result.outcome, 'pass', warm.stderr);
  const baseTag = warm.result.image!.tag;
  assert.equal(docker(['tag', baseTag, oldTag]).status, 0);
  builtTags.add(oldTag);
  mkdirSync(join(home, 'images'), { recursive: true });
  writeFileSync(join(home, 'images', oldHash), '');
  utimesSync(join(home, 'images', oldHash), new Date(fixedNow - 40 * 86400e3), new Date(fixedNow - 40 * 86400e3));
  assert.equal(docker(['create', '--name', orphanSlot, '--label', 'athanor.slot=2', oldTag, 'true']).status, 0);
  assert.equal(docker(['create', '--name', orphanServer, '--label', 'athanor.server=2', '-v', '/tmp/athanor-vol', oldTag, 'true']).status, 0);
  assert.equal(docker(['create', '--name', foreign, baseTag, 'true']).status, 0);
  const serverVol = docker(['inspect', '--format', '{{range .Mounts}}{{.Name}}{{end}}', orphanServer]).stdout.trim();
  assert.ok(serverVol !== '');
  t.after(() => { for (const name of [orphanSlot, orphanServer, foreign]) docker(['rm', '-f', '-v', name]); docker(['volume', 'rm', '-f', serverVol]); });
  utimesSync(join(home, 'last-prune'), new Date(fixedNow - 2 * 86400e3), new Date(fixedNow - 2 * 86400e3));
  const progress: string[] = [];
  const res = await runReal(t, repo, { prefix, now: () => fixedNow, cleanupAfter: () => () => {}, onProgress: (l) => progress.push(l) });
  assert.equal(res.result.outcome, 'pass', res.stderr);
  assert.deepEqual([orphanSlot, orphanServer].map((n) => docker(['container', 'inspect', n]).status === 0), [false, false]);
  assert.deepEqual([docker(['volume', 'inspect', serverVol]).status === 0, docker(['container', 'inspect', foreign]).status === 0, docker(['image', 'inspect', oldTag]).status === 0], [false, true, false]);
  assert.ok(progress.some((l) => /cleaned up 2 stopped containers and 1 old image\./.test(l)), progress.join('\n'));
});
