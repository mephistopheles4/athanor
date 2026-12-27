// prune's choices, and what athanor leaves alone. One top-level test per claim.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { mkdirSync, writeFileSync, utimesSync, existsSync, readdirSync, unlinkSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { run, prune, status } from '#dist/index.js';
import type { RunFile } from '#dist/index.js';
import { lockPath, acquire, tryPruneLock, ask, lockPort } from '#dist/slots.js';
import { said, makeRepo, isolate, fake, uniquePrefix, baseConfig, callsOf, tempDir, heldOpen } from '../helpers.ts';
import { until, comes } from '../wait.ts';

const hex = (c: string) => c.repeat(32);
const DAY = 24 * 60 * 60 * 1000;

function mark(home: string, hash: string, ageDays: number) {
  mkdirSync(join(home, 'images'), { recursive: true });
  const file = join(home, 'images', hash);
  writeFileSync(file, '');
  const when = new Date(Date.now() - ageDays * DAY);
  utimesSync(file, when, when);
}

test('C14 prune removes athanor tags unused for n days, keeps newer ones and other images, and --dry-run removes nothing', async (t) => {
  const home = isolate(t);
  const docker = fake(t);
  for (const tag of [`athanor:${hex('a')}`, `athanor:${hex('b')}`, 'alpine:3.20', 'athanor-other:x']) docker.addImage(tag);
  mark(home, hex('a'), 10);
  mark(home, hex('b'), 2);

  const dry = await prune({ docker: docker.docker, days: 5, dryRun: true });
  assert.deepEqual(dry, { schema: 1, dryRun: true, removed: [`athanor:${hex('a')}`], kept: [`athanor:${hex('b')}`] });
  assert.equal(callsOf(docker.calls(), 'rmi').length, 0);

  const real = await prune({ docker: docker.docker, days: 5 });
  assert.deepEqual(real.removed, [`athanor:${hex('a')}`]);
  assert.deepEqual(callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)), [`athanor:${hex('a')}`]);

  await t.test('without --days, pruneDays comes from the machine file, else 30', async (t) => {
    const home = isolate(t);
    const d = fake(t);
    d.addImage(`athanor:${hex('c')}`);
    mark(home, hex('c'), 10);
    assert.deepEqual((await prune({ docker: d.docker, dryRun: true })).removed, []);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ pruneDays: 7 }));
    assert.deepEqual((await prune({ docker: d.docker, dryRun: true })).removed, [`athanor:${hex('c')}`]);
  });
});

test('C26 athanor leaves alone what is not its own or is in use, and a prune before a run\'s slot leaves the run working', async (t) => {
  await t.test('prune keeps athanor:dev, an unmarked tag, and a tag in use by an athanor container', async (t) => {
    const home = isolate(t);
    const docker = fake(t);
    for (const tag of ['athanor:dev', `athanor:${hex('d')}`, `athanor:${hex('e')}`]) docker.addImage(tag);
    mark(home, hex('e'), 400);
    docker.addContainer('athanor-slot-1', { 'athanor.slot': '1' }, `athanor:${hex('e')}`);
    const result = await prune({ docker: docker.docker, days: 1 });
    assert.deepEqual(result.removed, []);
    assert.deepEqual(result.kept.sort(), [`athanor:${hex('d')}`, `athanor:${hex('e')}`]);
    assert.ok(existsSync(join(home, 'images', hex('d'))), 'an unmarked tag gets a mark');
  });

  await t.test('a same-named container without athanor\'s label is left alone and the run exits 125', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t);
    const prefix = uniquePrefix();
    docker.addContainer(`${prefix}-slot-1`, { other: 'x' });
    const result = await run({ cwd: repo, docker: docker.docker, prefix });
    assert.equal(result.exitCode, 125);
    assert.match(said(result), /without athanor's label/);
    assert.equal(callsOf(docker.calls(), 'rm').length, 0);
    assert.equal(callsOf(docker.calls(), 'run').length, 0);
  });

  await t.test('an image pruned while the run waits for its slot is built again, never pulled', async (t) => {
    isolate(t, { ATHANOR_MAX_RUNS: '1' });
    const prefix = uniquePrefix();
    const holder = net.createServer((s) => s.end('{}\n'));
    await new Promise<void>((r) => holder.listen(lockPath(prefix, 1), r));
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t);
    let waiting: () => void = () => {};
    const isWaiting = new Promise<void>((r) => { waiting = r; });
    const pending = run({ cwd: repo, docker: docker.docker, prefix, onProgress: (l) => /waiting/.test(l) && waiting() });
    await isWaiting;
    for (const f of readdirSync(join(docker.dir, 'images'))) unlinkSync(join(docker.dir, 'images', f));
    await new Promise((r) => holder.close(r));
    const result = await pending;
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.equal(callsOf(docker.calls(), 'build').length, 2);
    const args = callsOf(docker.calls(), 'run')[0].args;
    assert.equal(args[args.indexOf('--pull') + 1], 'never');
    assert.equal(callsOf(docker.calls(), 'pull').length, 0);
  });
});

function markAt(home: string, hash: string, whenMs: number) {
  mkdirSync(join(home, 'images'), { recursive: true });
  const file = join(home, 'images', hash);
  writeFileSync(file, '');
  const when = new Date(whenMs);
  utimesSync(file, when, when);
}

function writeLiveRun(home: string, fields: Partial<RunFile>, nowMs: number): string {
  const id = fields.run ?? 'aa'.repeat(8);
  const file: RunFile = {
    schema: 1, run: id, pid: process.pid, parentPid: process.pid, started: nowMs, worktree: '/w', repo: 'w', branch: 'main',
    command: 'test', args: ['node', 'test/run.mjs'], phase: 'config', phaseSince: nowMs, timeLimitSeconds: 60,
    output: { lines: 0, bytes: 0 }, heartbeatAt: nowMs, ...fields,
  };
  mkdirSync(join(home, 'runs'), { recursive: true });
  const path = join(home, 'runs', `${id}.json`);
  writeFileSync(path, JSON.stringify(file));
  return path;
}

test('MA3 post-run clean-up removes stopped orphan athanor containers and old images at most once a day, while manual prune stays images-only', async (t) => {
  await t.test('removes stopped orphans by 64-hex ID without -f and old images, keeps everything else, and runs once per 24h', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    let clock = 1_800_000_000_000;
    const now = () => clock;
    const docker = fake(t);

    // Old images: one standalone, one pinned by a stopped orphan slot container, one pinned by a running slot container.
    const oldFree = `athanor:${hex('1')}`;
    const oldFromOrphan = `athanor:${hex('2')}`;
    const oldFromRunning = `athanor:${hex('3')}`;
    const fresh = `athanor:${hex('4')}`;
    const unmarked = `athanor:${hex('5')}`;
    for (const tag of [oldFree, oldFromOrphan, oldFromRunning, fresh, unmarked, 'alpine:3.20', 'athanor:dev']) docker.addImage(tag);
    markAt(home, hex('1'), clock - 31 * DAY);
    markAt(home, hex('2'), clock - 31 * DAY);
    markAt(home, hex('3'), clock - 31 * DAY);
    markAt(home, hex('4'), clock - 5 * DAY);

    // Stopped orphan containers (slot & server) -> should be removed.
    docker.addContainer(`${prefix}-slot-2`, { 'athanor.slot': '2' }, oldFromOrphan, false);
    docker.addContainer(`${prefix}-server-2`, { 'athanor.server': '2' }, oldFromOrphan, false);
    // Containers that must stay: running slot, locked stopped slot (copying), locked stopped server, unlabelled, mismatched label.
    docker.addContainer(`${prefix}-slot-3`, { 'athanor.slot': '3' }, oldFromRunning, true);
    docker.addContainer(`${prefix}-slot-4`, { 'athanor.slot': '4' }, oldFromRunning, false);
    docker.addContainer(`${prefix}-server-3`, { 'athanor.server': '3' }, oldFromRunning, false);
    docker.addContainer('someone-elses-container', {}, oldFromRunning, false);
    docker.addContainer(`${prefix}-slot-5`, { 'athanor.slot': '6' }, oldFromRunning, false);

    // Hold slot 4 and server 3 locks directly so those stopped containers are not orphans.
    const holdLock = async (kind: 'slot' | 'server', n: number) => {
      const addr = lockPath(prefix, n, kind);
      assert.ok(addr !== null);
      const s = net.createServer((sock) => { sock.on('error', () => {}); sock.end('{}\n'); });
      await new Promise<void>((r) => (typeof addr === 'string' ? s.listen(addr, r) : s.listen(addr, r)));
      t.after(() => new Promise<void>((r) => s.close(() => r())));
    };
    await holdLock('slot', 4);
    await holdLock('server', 3);

    const progress: string[] = [];
    const first = await run({ cwd: repo, docker: docker.docker, prefix, now, onProgress: (l) => progress.push(l) });
    assert.equal(first.outcome, 'pass', JSON.stringify(first));
    assert.equal(first.exitCode, 0);

    // Check stopped orphan containers were removed by 64-hex ID without -f, and -v went specifically to the server container.
    const cleanRms = callsOf(docker.calls(), 'rm').filter((c) => !c.args.includes('-f'));
    assert.equal(cleanRms.length, 2, JSON.stringify(cleanRms));
    const slotId = createHash('sha256').update(`${prefix}-slot-2`).digest('hex');
    const serverId = createHash('sha256').update(`${prefix}-server-2`).digest('hex');
    const slotRm = cleanRms.find((c) => c.args.at(-1) === slotId);
    const serverRm = cleanRms.find((c) => c.args.at(-1) === serverId);
    assert.ok(slotRm && !slotRm.args.includes('-v'), JSON.stringify(cleanRms));
    assert.ok(serverRm && serverRm.args.includes('-v'), JSON.stringify(cleanRms));

    // Check images: oldFree and oldFromOrphan removed; oldFromRunning, fresh, unmarked, alpine, athanor:dev kept.
    const rmis = callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)).sort();
    assert.deepEqual(rmis, [oldFree, oldFromOrphan].sort());
    assert.ok(existsSync(join(home, 'images', hex('5'))), 'unmarked tag got a mark');

    // Containers that must stay still exist in fake docker.
    const leftContainers = readdirSync(join(docker.dir, 'containers')).map((f) => JSON.parse(readFileSync(join(docker.dir, 'containers', f), 'utf8')).name).sort();
    assert.deepEqual(leftContainers, [
      `${prefix}-server-3`, `${prefix}-slot-3`, `${prefix}-slot-4`, `${prefix}-slot-5`, 'someone-elses-container',
    ].sort());

    // Summary progress line printed once.
    const summary = progress.filter((l) => l.startsWith('cleaned up '));
    assert.equal(summary.length, 1, JSON.stringify(progress));
    assert.match(summary[0]!, /2 stopped containers and 2 old images/);

    // status() keeps StatusResult.containers free of internal id field.
    const st = await status({ docker: docker.docker, prefix });
    for (const c of st.containers) assert.equal('id' in c, false, JSON.stringify(c));

    // Second run 12 hours later makes zero clean-up Docker calls.
    clock += 12 * 60 * 60 * 1000;
    const oldLater = `athanor:${hex('6')}`;
    docker.addImage(oldLater);
    markAt(home, hex('6'), clock - 40 * DAY);
    const beforeSecond = docker.calls().length;
    const second = await run({ cwd: repo, docker: docker.docker, prefix, now });
    assert.equal(second.outcome, 'pass');
    const secondCalls = docker.calls().slice(beforeSecond);
    assert.equal(callsOf(secondCalls, 'images').length, 0);
    assert.equal(callsOf(secondCalls, 'ps').length, 0);
    assert.equal(callsOf(secondCalls, 'rmi').length, 0);

    // Third run 24 hours after first cleans up again and respects pruneDays from config.json.
    clock += 12 * 60 * 60 * 1000;
    writeFileSync(join(home, 'config.json'), JSON.stringify({ pruneDays: 7 }));
    const oldByConfig = `athanor:${hex('7')}`;
    docker.addImage(oldByConfig);
    markAt(home, hex('7'), clock - 10 * DAY);
    const beforeThird = docker.calls().length;
    const third = await run({ cwd: repo, docker: docker.docker, prefix, now });
    assert.equal(third.outcome, 'pass');
    const thirdRmis = callsOf(docker.calls().slice(beforeThird), 'rmi').map((c) => c.args.at(-1)).sort();
    assert.deepEqual(thirdRmis, [oldLater, oldByConfig].sort());
  });

  await t.test('manual athanor prune stays images-only and leaves stopped orphan containers alone', async (t) => {
    const home = isolate(t);
    const docker = fake(t);
    const tag = `athanor:${hex('8')}`;
    docker.addImage(tag);
    mark(home, hex('8'), 60);
    docker.addContainer('athanor-slot-2', { 'athanor.slot': '2' }, tag, false);
    const res = await prune({ docker: docker.docker, days: 30 });
    assert.deepEqual(res.removed, []);
    assert.deepEqual(res.kept, [tag]);
    assert.equal(callsOf(docker.calls(), 'rm').length, 0);
  });

  await t.test('macOS prune lock port is 47501 for athanor and disjoint from slots and servers', () => {
    assert.equal(lockPort('athanor', 'prune', 1), 47501);
  });
});

test('MA4 post-run clean-up skips on remote engines and on interrupted, busy, or setup-error runs', async (t) => {
  await t.test('remote engine via allowRemoteDocker skips clean-up', async (t) => {
    const home = isolate(t, { DOCKER_HOST: 'ssh://box.example' });
    writeFileSync(join(home, 'config.json'), JSON.stringify({ allowRemoteDocker: true }));
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t);
    const oldTag = `athanor:${hex('a')}`;
    docker.addImage(oldTag);
    mark(home, hex('a'), 60);
    const r = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix() });
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(callsOf(docker.calls(), 'images').length, 0);
    assert.equal(callsOf(docker.calls(), 'ps').length, 0);
    assert.equal(callsOf(docker.calls(), 'rmi').length, 0);
    assert.equal(existsSync(join(home, 'last-prune')), false);
  });

  await t.test('interrupted, busy, and setup-error runs skip clean-up', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const oldTag = `athanor:${hex('b')}`;

    // Interrupted during container run.
    const dockerInt = fake(t, { run: heldOpen() });
    dockerInt.addImage(oldTag);
    mark(home, hex('b'), 60);
    const stop = new AbortController();
    const pending = run({ cwd: repo, docker: dockerInt.docker, prefix: uniquePrefix(), signal: stop.signal });
    await until('container started', () => callsOf(dockerInt.calls(), 'run').length > 0);
    stop.abort();
    const intRes = await pending;
    assert.equal(intRes.outcome, 'interrupted');
    assert.equal(callsOf(dockerInt.calls(), 'images').length, 0);
    assert.equal(existsSync(join(home, 'last-prune')), false);

    // Setup/build error (no container ran).
    const dockerErr = fake(t, { buildFails: true });
    dockerErr.addImage(oldTag);
    const errRes = await run({ cwd: repo, docker: dockerErr.docker, prefix: uniquePrefix() });
    assert.equal(errRes.outcome, 'error');
    assert.equal(callsOf(dockerErr.calls(), 'images').length, 0);
    assert.equal(existsSync(join(home, 'last-prune')), false);

    // Busy (slot held, maxWaitMs triggers).
    const prefix = uniquePrefix();
    const dockerBusy = fake(t);
    dockerBusy.addImage(oldTag);
    const holder = await acquire({ prefix, limit: 1, info: { pid: process.pid, started: Date.now(), repo: 'r' } });
    t.after(() => holder!.release());
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxRuns: 1 }));
    const busyRes = await run({ cwd: repo, docker: dockerBusy.docker, prefix, maxWaitMs: 1 });
    assert.equal(busyRes.outcome, 'busy');
    assert.equal(callsOf(dockerBusy.calls(), 'images').length, 0);
    assert.equal(existsSync(join(home, 'last-prune')), false);
  });
});

test('MA5 post-run clean-up never alters outcome, exitCode, or RunResult fields, and prints at most one plain sanitized line on failure', async (t) => {
  await t.test('failing test keeps exitCode, outcome, and exact RunResult keys when clean-up removes items', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t, { run: { exitCode: 7 } });
    const oldTag = `athanor:${hex('c')}`;
    docker.addImage(oldTag);
    mark(home, hex('c'), 60);
    const r = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix() });
    assert.equal(r.outcome, 'fail');
    assert.equal(r.exitCode, 7);
    assert.deepEqual(Object.keys(r), ['schema', 'image', 'snapshot', 'untrackedLeftOut', 'waitedMs', 'slot', 'ranMs', 'outcome', 'exitCode']);
    assert.deepEqual(callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)), [oldTag]);
  });

  await t.test('Docker error during clean-up leaves outcome intact and emits one sanitized line with no NEXT', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t, { psFails: true, psFailText: 'ssh -l secretuser alice@box.example failed\x1b[31m\nsecond line' });
    const progress: string[] = [];
    const r = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), onProgress: (l) => progress.push(l) });
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(r.exitCode, 0);
    assert.equal(r.next, undefined);
    const cleanLines = progress.filter((l) => l.includes('clean-up'));
    assert.equal(cleanLines.length, 1, JSON.stringify(progress));
    assert.match(cleanLines[0]!, /^automatic clean-up failed \(/);
    assert.equal(cleanLines[0]!.includes('\n'), false);
    assert.equal(cleanLines[0]!.includes('secretuser'), false);
    assert.equal(cleanLines[0]!.includes('alice@'), false);
    assert.equal(cleanLines[0]!.includes('\x1b'), false);
  });

  await t.test('filesystem error updating last-prune leaves outcome intact and leaks no host path', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const missing = join(home, 'no-such-dir-ath50', 'target');
    let linked = true;
    try { symlinkSync(missing, join(home, 'last-prune')); } catch { linked = false; }
    if (!linked) { t.skip('symlinks not permitted'); return; }
    const progress: string[] = [];
    const r = await run({ cwd: repo, docker: fake(t).docker, prefix: uniquePrefix(), onProgress: (l) => progress.push(l) });
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(r.exitCode, 0);
    const cleanLines = progress.filter((l) => l.includes('clean-up'));
    assert.equal(cleanLines.length, 1, JSON.stringify(progress));
    assert.match(cleanLines[0]!, /could not update last-prune/);
    assert.equal(cleanLines[0]!.includes(home), false, 'no host path leaked');
  });
});

test('MA6 post-run clean-up stops at its 5-second ceiling on a hung Docker call, and stops quietly on caller abort', async (t) => {
  await t.test('hung docker images call is killed at 5000 ms via injected clock + timer', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const hold = join(tempDir(t, 'athanor-hold-'), 'release-images');
    const docker = fake(t, { imagesHoldUntil: hold });
    let clock = 1_800_000_000_000;
    let scheduledMs: number | undefined;
    let fireTimer: (() => void) | undefined;
    const progress: string[] = [];
    const pending = run({
      cwd: repo, docker: docker.docker, prefix: uniquePrefix(),
      now: () => clock,
      cleanupAfter: (ms, fn) => { scheduledMs = ms; fireTimer = fn; return () => {}; },
      onProgress: (l) => progress.push(l),
    });
    await until('cleanup docker images started', () => callsOf(docker.calls(), 'images').length === 1);
    assert.equal(scheduledMs, 5000);
    clock += 5000;
    fireTimer!();
    const r = await comes('run to return after 5s ceiling', pending);
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(r.exitCode, 0);
    const lines = progress.filter((l) => l.includes('clean-up'));
    assert.equal(lines.length, 1, JSON.stringify(progress));
    assert.match(lines[0]!, /stopped after 5 s/);
  });

  await t.test('caller abort during clean-up stops quietly without printing a timeout line', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const hold = join(tempDir(t, 'athanor-hold-'), 'release-images');
    const docker = fake(t, { imagesHoldUntil: hold });
    const stop = new AbortController();
    const progress: string[] = [];
    const pending = run({
      cwd: repo, docker: docker.docker, prefix: uniquePrefix(),
      signal: stop.signal,
      cleanupAfter: () => () => {},
      onProgress: (l) => progress.push(l),
    });
    await until('cleanup docker images started', () => callsOf(docker.calls(), 'images').length === 1);
    stop.abort();
    const r = await comes('run to return after caller abort during clean-up', pending);
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(r.exitCode, 0);
    assert.deepEqual(progress.filter((l) => l.includes('clean-up')), []);
  });
});

test('MA7 post-run clean-up never gets in the way of a concurrent run', async (t) => {
  await t.test('runs strictly after slot and run file are released', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    const hold = join(tempDir(t, 'athanor-hold-'), 'release-images');
    const docker = fake(t, { imagesHoldUntil: hold });
    const pending = run({ cwd: repo, docker: docker.docker, prefix, cleanupAfter: () => () => {} });
    await until('cleanup started', () => callsOf(docker.calls(), 'images').length === 1);
    assert.equal((await ask(prefix, 1)).held, false, 'slot is already free during clean-up');
    assert.deepEqual(readdirSync(join(home, 'runs')), [], 'run file and scratch are already gone');
    writeFileSync(hold, '');
    assert.equal((await pending).outcome, 'pass');
  });

  await t.test('skips immediately when OS prune lock is held without touching last-prune', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    const release = await tryPruneLock(prefix);
    assert.ok(release);
    t.after(() => release());
    const docker = fake(t);
    docker.addImage(`athanor:${hex('d')}`);
    mark(home, hex('d'), 60);
    const r = await run({ cwd: repo, docker: docker.docker, prefix });
    assert.equal(r.outcome, 'pass');
    assert.equal(callsOf(docker.calls(), 'images').length, 0);
    assert.equal(callsOf(docker.calls(), 'rmi').length, 0);
    assert.equal(existsSync(join(home, 'last-prune')), false);
  });

  await t.test('defers without touching last-prune while another live run is in config or image phase', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    const clock = 1_800_000_000_000;
    const now = () => clock;
    const docker = fake(t);
    const oldTag = `athanor:${hex('e')}`;
    docker.addImage(oldTag);
    markAt(home, hex('e'), clock - 60 * DAY);

    for (const phase of ['config', 'image'] as const) {
      const runPath = writeLiveRun(home, { phase }, clock);
      const r = await run({ cwd: repo, docker: docker.docker, prefix, now });
      assert.equal(r.outcome, 'pass');
      assert.equal(callsOf(docker.calls(), 'rmi').length, 0, `deferred in ${phase}`);
      assert.equal(existsSync(join(home, 'last-prune')), false, `last-prune untouched when deferred in ${phase}`);
      unlinkSync(runPath);
    }

    // Once no starting run remains, the next run cleans up.
    const next = await run({ cwd: repo, docker: docker.docker, prefix, now });
    assert.equal(next.outcome, 'pass');
    assert.deepEqual(callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)), [oldTag]);
  });

  await t.test('re-checks container state and OS lock right before docker rm', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    const clock = 1_800_000_000_000;
    const now = () => clock;
    const holdInspect = join(tempDir(t, 'athanor-hold-'), 'release-inspect');
    const docker = fake(t, { containerInspectHoldUntil: holdInspect });
    const tag = `athanor:${hex('3')}`;
    docker.addImage(tag);
    markAt(home, hex('3'), clock - 5 * DAY);

    // Three stopped orphan containers listed by ps BEFORE container inspect runs.
    docker.addContainer(`${prefix}-slot-2`, { 'athanor.slot': '2' }, tag, false);
    docker.addContainer(`${prefix}-slot-3`, { 'athanor.slot': '3' }, tag, false);
    docker.addContainer(`${prefix}-slot-4`, { 'athanor.slot': '4' }, tag, false);

    // Wait until ps has already listed all 3 as stopped and container inspect starts on the first one.
    const pending = run({ cwd: repo, docker: docker.docker, prefix, now, cleanupAfter: () => () => {} });
    await until('cleanup container inspect started', () => docker.calls().some((c) => c.args[0] === 'container' && c.args[1] === 'inspect' && /^[0-9a-f]{64}$/.test(c.args.at(-1) ?? '')));

    const firstId = docker.calls().find((c) => c.args[0] === 'container' && c.args[1] === 'inspect' && /^[0-9a-f]{64}$/.test(c.args.at(-1) ?? ''))!.args.at(-1)!;
    const idOf = (n: number) => createHash('sha256').update(`${prefix}-slot-${n}`).digest('hex');
    const firstSlot = [2, 3, 4].find((n) => idOf(n) === firstId)!;
    const [lockedSlot, keptOrphanSlot] = [2, 3, 4].filter((n) => n !== firstSlot) as [number, number];

    // Mutate state AFTER ps listed all three as stopped:
    // 1. Flip firstSlot to running: true so container inspect returns Running=true and skips rm.
    docker.addContainer(`${prefix}-slot-${firstSlot}`, { 'athanor.slot': String(firstSlot) }, tag, true);
    // 2. Take lockedSlot's OS lock so ask() returns held: true before its rm.
    const addr = lockPath(prefix, lockedSlot, 'slot');
    assert.ok(addr !== null);
    const holder = net.createServer((s) => { s.on('error', () => {}); s.end('{}\n'); });
    await new Promise<void>((r) => (typeof addr === 'string' ? holder.listen(addr, r) : holder.listen(addr, r)));
    t.after(() => new Promise<void>((r) => holder.close(() => r())));

    writeFileSync(holdInspect, '');
    const res = await comes('run to finish', pending);
    assert.equal(res.outcome, 'pass');

    // Only keptOrphanSlot was removed; firstSlot (flipped running) and lockedSlot (lock taken) stayed.
    const cleanRms = callsOf(docker.calls(), 'rm').filter((c) => !c.args.includes('-f')).map((c) => c.args.at(-1));
    assert.deepEqual(cleanRms, [idOf(keptOrphanSlot)]);
  });

  await t.test('re-stats image mark and re-checks live run files right before docker rmi', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const prefix = uniquePrefix();
    const clock = 1_800_000_000_000;
    const now = () => clock;
    const holdRmi = join(tempDir(t, 'athanor-hold-'), 'release-rmi');
    const docker = fake(t, { rmiHoldUntil: holdRmi });

    const tags = [`athanor:${hex('1')}`, `athanor:${hex('2')}`, `athanor:${hex('3')}`];
    for (const tag of tags) {
      docker.addImage(tag);
      markAt(home, tag.split(':')[1]!, clock - 60 * DAY);
    }

    // Hold during the first docker rmi so all 3 tags are already in candidates.
    const pending = run({ cwd: repo, docker: docker.docker, prefix, now, cleanupAfter: () => () => {} });
    await until('first docker rmi started', () => callsOf(docker.calls(), 'rmi').length === 1);

    const firstTag = callsOf(docker.calls(), 'rmi')[0]!.args.at(-1)!;
    const [refreshedTag, liveRunTag] = tags.filter((t) => t !== firstTag) as [string, string];
    // Refresh one remaining candidate's mark and record the other in a live run file.
    markAt(home, refreshedTag.split(':')[1]!, clock);
    writeLiveRun(home, { phase: 'snapshot', image: liveRunTag }, clock);

    writeFileSync(holdRmi, '');
    const res = await comes('run to finish', pending);
    assert.equal(res.outcome, 'pass');
    assert.deepEqual(callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)), [firstTag]);
  });

  await t.test('a starting run refreshes an existing old image mark right after buildContext before settleImage', async (t) => {
    const home = isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const clock = 1_800_000_000_000;
    const now = () => clock;
    const holdBuild = join(tempDir(t, 'athanor-hold-'), 'release-build');
    // First run to learn the repo's image tag & hash.
    const first = await run({ cwd: repo, docker: fake(t).docker, prefix: uniquePrefix(), now });
    assert.equal(first.outcome, 'pass');
    const hash = first.image!.tag.split(':')[1]!;
    // Age the mark back 60 days, and hold the second run during build (image missing) to observe mark refreshed BEFORE build finishes.
    markAt(home, hash, clock - 60 * DAY);
    const docker = fake(t, { buildHoldUntil: holdBuild });
    const pending = run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), now });
    await until('build started', () => callsOf(docker.calls(), 'build').length === 1);
    assert.equal(statSync(join(home, 'images', hash)).mtimeMs, clock);
    writeFileSync(holdBuild, '');
    assert.equal((await pending).outcome, 'pass');
  });
});
