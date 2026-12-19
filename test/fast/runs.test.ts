// Who holds a slot, who waits, and how far each run has got (docs/spec/04-claims-machine.md).
// One top-level test per claim, WH1 to WH12, MA1 and MA2.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { run, status } from '#dist/index.js';
import type { RunResult, RunFile } from '#dist/index.js';
import { statusLines } from '#dist/cli.js';
import { acquire, lockPath } from '#dist/slots.js';
import { said, makeRepo, isolate, fake, uniquePrefix, baseConfig, callsOf, cli, tempDir, heldOpen } from '../helpers.ts';
import { until, bounded, comes } from '../wait.ts';

// Short intervals, so no test waits long (ADR 0003).
const times = { heartbeatMs: 200, writeMs: 100, liveMs: 1500 };

const runFiles = (home: string): RunFile[] => {
  let names: string[] = [];
  try { names = readdirSync(join(home, 'runs')); } catch { return []; }
  return names.filter((n) => /^[0-9a-f]{16}\.json$/.test(n)).map((n) => JSON.parse(readFileSync(join(home, 'runs', n), 'utf8')));
};

// A run file another process might have left, written by hand.
function writeRunFile(home: string, fields: Partial<RunFile>): RunFile {
  const now = Date.now();
  const file: RunFile = {
    schema: 1, run: 'ab'.repeat(8), pid: process.pid, parentPid: process.pid, started: now, worktree: '/w', repo: 'w', branch: 'main',
    command: 'test', args: ['node', 'test/run.mjs'], phase: 'waiting', phaseSince: now, waitingSince: now, timeLimitSeconds: 60,
    output: { lines: 0, bytes: 0 }, heartbeatAt: now, ...fields,
  };
  mkdirSync(join(home, 'runs'), { recursive: true });
  writeFileSync(join(home, 'runs', `${file.run}.json`), JSON.stringify(file));
  return file;
}

// Hold slot n from this test's process with an athanor answer.
async function holdSlot(t: TestContext, prefix: string, limit: number) {
  const slot = await acquire({ prefix, limit, info: { pid: process.pid, started: Date.now(), repo: 'other' } });
  assert.ok(slot);
  t.after(() => slot.release());
  return slot;
}

test('WH1 ATHANOR_OWNER: a bad value ends the run with 125 before any Docker call; a good one shows in status and the label', async (t) => {
  for (const bad of ['x'.repeat(65), 'two\nlines', 'tab\there']) {
    await t.test(JSON.stringify(bad.slice(0, 12)), async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: baseConfig });
      const docker = fake(t);
      const result = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), owner: bad });
      assert.equal(result.exitCode, 125);
      assert.match(said(result), /ATHANOR_OWNER/);
      assert.equal(docker.calls().length, 0);
    });
  }

  await t.test('the CLI reads it from the environment', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const r = await cli(['run', 'test'], { cwd: repo, env: { ATHANOR_HOME: home, ATHANOR_OWNER: 'x'.repeat(65) } });
    assert.equal(r.code, 125);
    assert.match(r.stderr, /ATHANOR_OWNER[\s\S]*\nNEXT: /);
  });

  await t.test('a good one', async (t) => {
    const home = isolate(t);
    const prefix = uniquePrefix();
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t, { run: heldOpen() });
    const stop = new AbortController();
    t.after(() => stop.abort());
    const pending = run({ cwd: repo, docker: docker.docker, prefix, owner: 'build-7 @ lead/1', signal: stop.signal, runFileTimes: times });
    await until('the container', () => callsOf(docker.calls(), 'run').length, (n) => n > 0);
    const s = await status({ docker: docker.docker, prefix });
    assert.equal(s.runs[0]?.owner, 'build-7 @ lead/1');
    assert.ok(statusLines(s).some((l) => l.startsWith('slot 1: build-7 @ lead/1 (worktree ')), statusLines(s).join('\n'));
    assert.ok(callsOf(docker.calls(), 'run')[0]!.args.includes('athanor.owner=build-7 @ lead/1'));
    stop.abort();
    await pending;
    assert.equal(runFiles(home).length, 0);
  });
});

test('WH2 a run keeps exactly one run file while it lives, with every field, and none after any ending', async (t) => {
  const fields = ['schema', 'run', 'pid', 'parentPid', 'started', 'worktree', 'repo', 'branch', 'command', 'args', 'phase', 'phaseSince',
    'slot', 'slotSince', 'timeLimitSeconds', 'output', 'heartbeatAt'];
  const home = isolate(t);
  const prefix = uniquePrefix();
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t, { run: heldOpen() });
  const stop = new AbortController();
  t.after(() => stop.abort());
  const pending = run({ cwd: repo, docker: docker.docker, prefix, signal: stop.signal, runFileTimes: times });
  const files = await until('a running run file', () => runFiles(home), (f) => f[0]?.phase === 'running');
  assert.equal(files.length, 1);
  const f = files[0]!;
  for (const k of fields) assert.ok(k in f, `the run file has ${k}`);
  assert.equal(f.pid, process.pid);
  assert.equal(f.worktree, repo);
  assert.equal(f.repo, basename(repo));
  assert.equal(f.branch, 'main');
  assert.equal(f.command, 'test');
  assert.deepEqual(f.args, ['node', 'test/run.mjs']);
  assert.equal(f.slot, 1);
  stop.abort();
  assert.equal((await pending).outcome, 'interrupted');
  assert.equal(runFiles(home).length, 0, 'none after interrupted');

  const endings: [string, Record<string, unknown>, Partial<Parameters<typeof run>[0]>][] = [
    ['pass', {}, {}],
    ['fail', { run: { exitCode: 3 } }, {}],
    ['timeout', { run: heldOpen() }, { timeLimitSeconds: 1, graceSeconds: 1 }],
    ['error', { run: { runFails: true } }, {}],
  ];
  for (const [outcome, scenario, extra] of endings) {
    await t.test(outcome, async (t) => {
      const home = isolate(t);
      const result = await run({ cwd: repo, docker: fake(t, scenario).docker, prefix: uniquePrefix(), runFileTimes: times, ...extra });
      assert.equal(result.outcome, outcome);
      assert.equal(runFiles(home).length, 0);
    });
  }
});

test('WH3 status names the phase of a run that holds no slot yet', async (t) => {
  await t.test('building the test image', async (t) => {
    const home = isolate(t);
    const prefix = uniquePrefix();
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t, { buildHoldUntil: heldOpen().holdUntil });
    const stop = new AbortController();
    t.after(() => stop.abort());
    const pending = run({ cwd: repo, docker: docker.docker, prefix, signal: stop.signal, runFileTimes: times });
    await until('the image phase', () => runFiles(home), (f) => f[0]?.phase === 'image');
    const s = await status({ docker: docker.docker, prefix });
    assert.equal(s.runs[0]?.phase, 'image');
    assert.equal(s.runs[0]?.slot, undefined);
    assert.ok(statusLines(s).some((l) => /^run pid \d+: worktree .*, building the test image since /.test(l)), statusLines(s).join('\n'));
    stop.abort();
    await pending;
  });

  await t.test('taking its snapshot', async (t) => {
    const home = isolate(t);
    writeRunFile(home, { phase: 'snapshot', waitingSince: undefined });
    const s = await status({ docker: fake(t).docker, prefix: uniquePrefix() });
    assert.ok(statusLines(s).some((l) => /^run pid \d+: worktree w, branch main, test .*, taking its snapshot since /.test(l)), statusLines(s).join('\n'));
  });
});

test('WH4 while a test prints, status shows the lines, the last output, and the time used of the limit', async (t) => {
  const home = isolate(t);
  const prefix = uniquePrefix();
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t, { run: { stdout: 'one\ntwo\nthree\n', ...heldOpen() } });
  const stop = new AbortController();
  t.after(() => stop.abort());
  const before = Date.now();
  const pending = run({ cwd: repo, docker: docker.docker, prefix, signal: stop.signal, runFileTimes: times, timeLimitSeconds: 900 });
  const s = await until('three lines', () => status({ docker: docker.docker, prefix }), (s) => s.runs[0]?.output.lines === 3);
  const r = s.runs[0]!;
  assert.ok(r.output.lastAt !== undefined && r.output.lastAt >= before, 'the last output is from this run');
  assert.ok(statusLines(s).some((l) => /^slot 1: .*, running \d+s of 15m, 3 lines, last output \d+s ago, since /.test(l)), statusLines(s).join('\n'));
  stop.abort();
  await pending;
});

// Start runs one after another with a limit of 1, each once the one before is
// holding or queued. Returns their promises, results in the order they ended.
// The first holds its slot until release() is called.
async function queued(t: TestContext, count: number) {
  const home = isolate(t, { ATHANOR_MAX_RUNS: '1' });
  const prefix = uniquePrefix();
  const repo = makeRepo(t, { athanor: baseConfig });
  const hold = join(tempDir(t, 'athanor-hold-'), 'release');
  const release = (): void => writeFileSync(hold, '');
  const docker = fake(t, { run: { holdUntil: hold } });
  const ended: number[] = [];
  const pending: Promise<RunResult>[] = [];
  for (let i = 0; i < count; i++) {
    pending.push(run({ cwd: repo, docker: docker.docker, prefix, runFileTimes: times }).then((r) => { ended.push(i); return r; }));
    await until(`run ${i} in place`, () => runFiles(home), (f) => f.length === i + 1 && f.every((x) => x.phase === 'waiting' || x.phase === 'running' || x.phase === 'starting'));
  }
  return { home, prefix, docker, pending, ended, release };
}

test('WH5 with a limit of 1 and three runs, status shows one holder and two waiters in arrival order', async (t) => {
  const { prefix, docker, pending, release } = await queued(t, 3);
  const s = await status({ docker: docker.docker, prefix });
  const holders = s.runs.filter((r) => r.slot !== undefined);
  const waiters = s.runs.filter((r) => r.position !== undefined);
  assert.equal(holders.length, 1);
  assert.deepEqual(waiters.map((r) => r.position), [1, 2]);
  assert.ok(waiters[0]!.waitingSince! <= waiters[1]!.waitingSince!);
  const lines = statusLines(s);
  assert.ok(lines.some((l) => l.startsWith('waiting 1: ')) && lines.some((l) => l.startsWith('waiting 2: ')), lines.join('\n'));
  release();
  await comes('the queued runs to end', Promise.all(pending));
});

test('WH6 slots go in arrival order, and a waiter whose heartbeat stopped is passed over once it is 15 seconds old', async (t) => {
  await t.test('arrival order', async (t) => {
    const { pending, ended, release } = await queued(t, 3);
    release();
    const results = await comes('the queued runs to end', Promise.all(pending));
    assert.deepEqual(results.map((r) => r.outcome), ['pass', 'pass', 'pass']);
    assert.deepEqual(ended, [0, 1, 2]);
  });

  await t.test('a stopped waiter', async (t) => {
    const home = isolate(t);
    // An earlier waiter that no longer writes its heartbeat; every slot is free.
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t);
    // The queue reads a hand clock (ADR 0003): the waiter's last heartbeat is 1 s
    // old until the test moves the clock a live time past it. The live time is an
    // hour, so by the real clock the waiter stays live for the whole test, and only
    // the hand clock can pass it over. This run's own heartbeats come later than
    // that beat, so the run itself stays live at both times.
    const beat = Date.now() - 1000;
    writeRunFile(home, { waitingSince: beat - 60000, heartbeatAt: beat });
    let clock = beat + 1000;
    const lines: string[] = [];
    const pending = run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), runFileTimes: { ...times, liveMs: 3_600_000 }, now: () => clock, onProgress: (l) => lines.push(l) });
    await until('the run to wait behind the live waiter', () => lines, (l) => l.some((x) => /waiting for a free run slot: .*1 run ahead of this one/.test(x)));
    assert.equal(callsOf(docker.calls(), 'run').length, 0, 'it left the free slot to the earlier waiter while it was live');
    clock = beat + 3_600_000;
    const result = await comes('the queued runs to end', pending);
    assert.equal(result.outcome, 'pass', 'and passed it over once its heartbeat was a live time old');
    assert.equal(callsOf(docker.calls(), 'run').length, 1);
  });

  await t.test('a waiter already stale by the real clock', async (t) => {
    const home = isolate(t);
    // With no hand clock the queue reads the real one: a heartbeat older than the
    // live time already is passed over at once, and the run takes the free slot.
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t);
    const beat = Date.now() - 60_000;
    writeRunFile(home, { waitingSince: beat - 60_000, heartbeatAt: beat });
    const lines: string[] = [];
    const result = await comes('the run to end', run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), runFileTimes: { ...times, liveMs: 15000 }, onProgress: (l) => lines.push(l) }));
    assert.equal(result.outcome, 'pass');
    assert.ok(!lines.some((l) => /run ahead of this one/.test(l) && !/no run ahead/.test(l)), `it never waited behind the stale waiter: ${lines.join(' | ')}`);
  });
});

test('WH7 a run that waits past --max-wait ends with exit 75, outcome busy, a NEXT: line, no container and no run file', async (t) => {
  const home = isolate(t, { ATHANOR_MAX_RUNS: '1' });
  const prefix = uniquePrefix();
  await holdSlot(t, prefix, 1);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const lines: string[] = [];
  const result = await run({ cwd: repo, docker: docker.docker, prefix, maxWaitMs: 1000, runFileTimes: times, onProgress: (l) => lines.push(l) });
  assert.equal(result.exitCode, 75);
  assert.equal(result.outcome, 'busy');
  assert.match(said(result), /nothing ran[\s\S]*athanor status/);
  assert.equal(callsOf(docker.calls(), 'run').length, 0);
  assert.equal(runFiles(home).length, 0);
  assert.ok(lines.some((l) => /all 1 are in use, no run ahead of this one/.test(l)), lines.join('\n'));

  await t.test('a bad value exits 125 with a NEXT: line', async (t) => {
    const home = isolate(t);
    for (const [args, env] of [[['--max-wait', '0'], {}], [[], { ATHANOR_MAX_WAIT: 'soon' }]] as [string[], Record<string, string>][]) {
      const r = await cli(['run', ...args, 'test'], { cwd: repo, env: { ATHANOR_HOME: home, ...env } });
      assert.equal(r.code, 125);
      assert.match(r.stderr, /(--max-wait|ATHANOR_MAX_WAIT) must be a whole number[\s\S]*\nNEXT: /);
    }
  });
});

test('WH8 the container carries only the six athanor labels, and no path, branch or argument', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: { ...baseConfig, commands: { test: { argv: ['node', 'test/run.mjs'], args: true } } } });
  const docker = fake(t);
  const result = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), owner: 'lead-1', args: ['--secret-arg'], runFileTimes: times });
  assert.equal(result.outcome, 'pass', result.message);
  const args = callsOf(docker.calls(), 'run')[0]!.args;
  const labels = args.flatMap((a, i) => (args[i - 1] === '--label' ? [a] : []));
  assert.deepEqual(labels.map((l) => l.split('=')[0]).sort(),
    ['athanor.command', 'athanor.owner', 'athanor.repo', 'athanor.run', 'athanor.slot', 'athanor.started']);
  assert.ok(labels.includes('athanor.command=test'));
  assert.ok(labels.includes(`athanor.repo=${basename(repo)}`));
  for (const l of labels) {
    assert.ok(!l.includes(repo) && !l.includes('main') && !l.includes('--secret-arg'), l);
  }
});

test('WH9 the slot lock answers with today\'s fields and the run id, and nothing else', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t, { run: heldOpen() });
  const stop = new AbortController();
  t.after(() => stop.abort());
  const pending = run({ cwd: repo, docker: docker.docker, prefix, owner: 'lead-1', signal: stop.signal, runFileTimes: times });
  await until('the container', () => callsOf(docker.calls(), 'run').length, (n) => n > 0);
  const address = lockPath(prefix, 1)!;
  const line = await new Promise<string>((resolve) => {
    const s = typeof address === 'string' ? net.connect(address) : net.connect(address);
    let data = '';
    s.on('data', (c) => (data += c));
    s.on('end', () => resolve(data));
  });
  const answer = JSON.parse(line);
  assert.deepEqual(Object.keys(answer).sort(), ['limit', 'pid', 'repo', 'run', 'slot', 'started']);
  assert.match(answer.run, /^[0-9a-f]{16}$/);
  stop.abort();
  await pending;
});

test('WH10 a container on a free slot shows its owner, repo, command, start and state, with a NEXT: line', async (t) => {
  isolate(t);
  const prefix = uniquePrefix();
  const docker = fake(t);
  docker.addContainer(`${prefix}-slot-2`, {
    'athanor.slot': '2', 'athanor.run': 'cd'.repeat(8), 'athanor.owner': 'build-9', 'athanor.repo': 'w3',
    'athanor.command': 'types', 'athanor.started': '2026-12-10T01:00:00.000Z',
  });
  const s = await status({ docker: docker.docker, prefix });
  assert.deepEqual(s.containers, [{
    name: `${prefix}-slot-2`, slot: 2, orphan: true, running: true, run: 'cd'.repeat(8), owner: 'build-9', repo: 'w3',
    command: 'types', started: '2026-12-10T01:00:00.000Z',
  }]);
  const lines = statusLines(s);
  assert.ok(lines.includes(`container ${prefix}-slot-2 on slot 2, an orphan: its slot is free; owner build-9, repo w3, command types, started 2026-12-10T01:00:00.000Z; still running.`), lines.join('\n'));
  assert.ok(lines.includes(`NEXT: docker rm -f ${prefix}-slot-2 removes it, or the next run on slot 2 does.`), lines.join('\n'));
});

test('WH11 a run file gone stale shows as ended without cleaning up; the next run removes one over 10 minutes old', async (t) => {
  const home = isolate(t);
  const recent = writeRunFile(home, { run: '11'.repeat(8), owner: 'gone-1', phase: 'running', waitingSince: undefined, slot: 1, heartbeatAt: Date.now() - 60000 });
  const old = writeRunFile(home, { run: '22'.repeat(8), owner: 'gone-2', heartbeatAt: Date.now() - 11 * 60000 });
  const docker = fake(t);
  const s = await status({ docker: docker.docker, prefix: uniquePrefix() });
  const lines = statusLines(s);
  assert.ok(lines.some((l) => /^run pid \d+: gone-1 \(worktree w, branch main\), .*ended without cleaning up/.test(l)), lines.join('\n'));
  assert.equal(s.runs.find((r) => r.run === recent.run)?.live, false);

  const repo = makeRepo(t, { athanor: baseConfig });
  assert.equal((await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), runFileTimes: { ...times, liveMs: 1 } })).outcome, 'pass');
  const left = runFiles(home).map((f) => f.run);
  assert.ok(left.includes(recent.run), 'one under 10 minutes old stays');
  assert.ok(!left.includes(old.run), 'one over 10 minutes old is removed');
});

test('WH12 a live run whose caller has ended is flagged with a NEXT: line, and athanor stops nothing', async (t) => {
  const home = isolate(t);
  const gone = bounded(process.execPath, ['-e', 'process.exit(0)']).pid!;
  writeRunFile(home, { parentPid: gone, phase: 'running', waitingSince: undefined, slot: 1 });
  const docker = fake(t);
  const s = await status({ docker: docker.docker, prefix: uniquePrefix() });
  assert.equal(s.runs[0]?.callerEnded, true);
  const lines = statusLines(s);
  assert.ok(lines.some((l) => l.includes(`its caller (pid ${gone}) has ended`)), lines.join('\n'));
  assert.ok(lines.includes(`NEXT: stop pid ${process.pid} if nobody needs this run.`), lines.join('\n'));
  assert.equal(docker.calls().filter((c) => c.args[0] !== 'ps').length, 0, 'status stopped nothing');
});

test('MA1 a waiting run prints its place again each time the runs ahead of it change, and not while it stays the same', async (t) => {
  const home = isolate(t, { ATHANOR_MAX_RUNS: '1' });
  const prefix = uniquePrefix();
  const holder = await holdSlot(t, prefix, 1);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  // Two earlier waiters, live for the whole test: their heartbeats stay young under an hour's live time.
  const a = writeRunFile(home, { run: 'a'.repeat(16), waitingSince: Date.now() - 2000 });
  const b = writeRunFile(home, { run: 'b'.repeat(16), waitingSince: Date.now() - 1000 });
  const drop = (f: RunFile): void => rmSync(join(home, 'runs', `${f.run}.json`), { force: true });
  const lines: string[] = [];
  // The minute between notices shortened to a second, about the time of one round of the wait (ADR 0003).
  const pending = run({ cwd: repo, docker: docker.docker, prefix, waitNoticeMs: 1000, runFileTimes: { ...times, liveMs: 3_600_000 }, onProgress: (l) => lines.push(l) });
  const places = (): string[] => lines.filter((l) => /ahead of this one/.test(l) && !l.startsWith('still waiting'));
  await until('the first waiting line', places, (p) => p.length === 1);
  assert.match(places()[0]!, /all 1 are in use, 2 runs ahead of this one/);
  // Two later notices on the same path, with no place line before them.
  await until('two notices that it still waits', () => lines, (l) => l.filter((x) => x.startsWith('still waiting')).length >= 2);
  assert.equal(places().length, 1, `no new line while the place stays the same:\n${lines.join('\n')}`);
  drop(a);
  await until('the place once one waiter left', places, (p) => p.length === 2);
  assert.equal(places()[1], 'waiting for a free run slot: the queue moved, 1 run ahead of this one.');
  drop(b);
  await until('the place once both left', places, (p) => p.length === 3);
  assert.equal(places()[2], 'waiting for a free run slot: the queue moved, no run ahead of this one.');
  await holder.release();
  assert.equal((await pending).outcome, 'pass');
  assert.equal(places().length, 3, lines.join('\n'));
});

test('MA2 a run that still waits prints a line each minute with how long it has waited and how many runs are ahead', async (t) => {
  const home = isolate(t, { ATHANOR_MAX_RUNS: '1' });
  const prefix = uniquePrefix();
  const holder = await holdSlot(t, prefix, 1);
  const repo = makeRepo(t, { athanor: baseConfig });
  // The container runs until the test lets it end.
  const release = join(tempDir(t, 'athanor-hold-'), 'release');
  const docker = fake(t, { run: { holdUntil: release } });
  // One earlier waiter, live for the whole test: its heartbeat stays young under an hour's live time.
  const a = writeRunFile(home, { run: 'a'.repeat(16), waitingSince: Date.now() - 1000 });
  const lines: string[] = [];
  // The minute shortened to half a second (ADR 0003).
  const pending = run({ cwd: repo, docker: docker.docker, prefix, waitNoticeMs: 500, runFileTimes: { ...times, liveMs: 3_600_000 }, onProgress: (l) => lines.push(l) });
  const still = (): string[] => lines.filter((l) => l.startsWith('still waiting'));
  await until('three notices that it still waits', still, (s) => s.length >= 3);
  const waited = still().map((l) => {
    const m = /^still waiting for a free run slot after (\d+)s: all 1 are in use, 1 run ahead of this one\.$/.exec(l);
    assert.ok(m, l);
    return Number(m[1]);
  });
  assert.ok(waited.every((s, i) => i === 0 || s >= waited[i - 1]!) && waited.at(-1)! >= 1 && waited.every((s) => s < 60), `how long it has waited, in seconds and growing: ${waited.join(', ')}`);

  // The wait ends; the run's own heartbeat, every 200 ms, is the later event. Four
  // of them span more than one notice, and no notice may come among them.
  rmSync(join(home, 'runs', `${a.run}.json`), { force: true });
  await holder.release();
  await until('the container', () => callsOf(docker.calls(), 'run').length > 0);
  const told = still().length;
  const beats = new Set<number>();
  await until('four heartbeats of the running run', () => {
    for (const f of runFiles(home)) if (f.phase === 'running') beats.add(f.heartbeatAt);
    return beats.size;
  }, (n) => n >= 4);
  assert.equal(still().length, told, 'no line once the wait has ended');
  writeFileSync(release, '');
  assert.equal((await comes('the run to end', pending)).outcome, 'pass');
});
