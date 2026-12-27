// prune's choices, and what athanor leaves alone. One top-level test per claim.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { mkdirSync, writeFileSync, utimesSync, existsSync, readdirSync, unlinkSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { run, prune, status } from '#dist/index.js';
import { lockPath, acquire, ask } from '#dist/slots.js';
import { said, makeRepo, isolate, fake, uniquePrefix, baseConfig, callsOf, tempDir, heldOpen } from '../helpers.ts';
import { until, comes } from '../wait.ts';

const hex = (c: string) => c.repeat(32);
const DAY = 24 * 60 * 60 * 1000;

function mark(home: string, hash: string, ageDays: number, nowMs = Date.now()) {
  mkdirSync(join(home, 'images'), { recursive: true });
  const file = join(home, 'images', hash);
  writeFileSync(file, '');
  const when = new Date(nowMs - ageDays * DAY);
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

async function holdLock(t: TestContext, prefix: string, kind: 'slot' | 'server', n: number) {
  const addr = lockPath(prefix, n, kind);
  const s = net.createServer((sock) => { sock.on('error', () => {}); sock.end('{}\n'); });
  await new Promise<void>((r) => (typeof addr === 'string' ? s.listen(addr, r) : s.listen(addr!, r)));
  t.after(() => new Promise<void>((r) => s.close(() => r())));
}

test('MA3 post-run clean-up removes stopped orphan athanor containers and old images at most once a day, while manual prune stays images-only', async (t) => {
  const home = isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const prefix = uniquePrefix();
  let clock = 1_800_000_000_000;
  const now = () => clock;
  const docker = fake(t);
  const [oldFree, oldOrphan, oldBusy, fresh, unmarked] = ['1', '2', '3', '4', '5'].map((c) => `athanor:${hex(c)}`) as [string, string, string, string, string];
  for (const tag of [oldFree, oldOrphan, oldBusy, fresh, unmarked, 'alpine:3.20', 'athanor:dev']) docker.addImage(tag);
  for (const [c, age] of [['1', 31], ['2', 31], ['3', 31], ['4', 5]] as const) mark(home, hex(c), age, clock);
  for (const [name, labels, img, running] of [
    [`${prefix}-slot-2`, { 'athanor.slot': '2' }, oldOrphan, false], [`${prefix}-server-2`, { 'athanor.server': '2' }, oldOrphan, false],
    [`${prefix}-slot-3`, { 'athanor.slot': '3' }, oldBusy, true], [`${prefix}-slot-4`, { 'athanor.slot': '4' }, oldBusy, false],
    [`${prefix}-server-3`, { 'athanor.server': '3' }, oldBusy, false], ['foreign', {}, oldBusy, false],
    [`${prefix}-slot-5`, { 'athanor.slot': '6' }, oldBusy, false],
  ] as [string, Record<string, string>, string, boolean][]) docker.addContainer(name, labels, img, running);
  await holdLock(t, prefix, 'slot', 4);
  await holdLock(t, prefix, 'server', 3);

  const progress: string[] = [];
  assert.equal((await run({ cwd: repo, docker: docker.docker, prefix, now, onProgress: (l) => progress.push(l) })).outcome, 'pass');
  const cleanRms = callsOf(docker.calls(), 'rm').filter((c) => !c.args.includes('-f'));
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  assert.equal(cleanRms.length, 2, JSON.stringify(cleanRms));
  assert.ok(cleanRms.some((c) => c.args.at(-1) === sha(`${prefix}-slot-2`) && !c.args.includes('-v')));
  assert.ok(cleanRms.some((c) => c.args.at(-1) === sha(`${prefix}-server-2`) && c.args.includes('-v')));
  assert.deepEqual(callsOf(docker.calls(), 'rmi').map((c) => c.args.at(-1)).sort(), [oldFree, oldOrphan].sort());
  assert.ok(existsSync(join(home, 'images', hex('5'))));
  assert.deepEqual(
    readdirSync(join(docker.dir, 'containers')).map((f) => JSON.parse(readFileSync(join(docker.dir, 'containers', f), 'utf8')).name).sort(),
    [`${prefix}-server-3`, `${prefix}-slot-3`, `${prefix}-slot-4`, `${prefix}-slot-5`, 'foreign'].sort(),
  );
  assert.deepEqual(progress.filter((l) => l.startsWith('cleaned up ')), ['cleaned up 2 stopped containers and 2 old images.']);
  for (const c of (await status({ docker: docker.docker, prefix })).containers) assert.equal('id' in c, false);

  clock += 12 * 60 * 60 * 1000;
  docker.addImage(`athanor:${hex('6')}`);
  mark(home, hex('6'), 40, clock);
  const at12 = docker.calls().length;
  assert.equal((await run({ cwd: repo, docker: docker.docker, prefix, now })).outcome, 'pass');
  assert.equal(docker.calls().slice(at12).filter((c) => ['ps', 'images', 'rmi'].includes(c.args[0]!)).length, 0);

  clock += 12 * 60 * 60 * 1000;
  writeFileSync(join(home, 'config.json'), JSON.stringify({ pruneDays: 7 }));
  docker.addImage(`athanor:${hex('7')}`);
  mark(home, hex('7'), 10, clock);
  const at24 = docker.calls().length;
  assert.equal((await run({ cwd: repo, docker: docker.docker, prefix, now })).outcome, 'pass');
  assert.deepEqual(callsOf(docker.calls().slice(at24), 'rmi').map((c) => c.args.at(-1)).sort(), [`athanor:${hex('6')}`, `athanor:${hex('7')}`].sort());

  const dManual = fake(t);
  dManual.addImage(`athanor:${hex('8')}`);
  mark(home, hex('8'), 60);
  dManual.addContainer('athanor-slot-2', { 'athanor.slot': '2' }, `athanor:${hex('8')}`, false);
  const manual = await prune({ docker: dManual.docker, days: 30 });
  assert.deepEqual([manual.removed, manual.kept, callsOf(dManual.calls(), 'rm').length], [[], [`athanor:${hex('8')}`], 0]);
});

test('MA4 post-run clean-up skips on remote engines and on interrupted, busy, or setup-error runs', async (t) => {
  const home = isolate(t, { DOCKER_HOST: 'ssh://box.example' });
  writeFileSync(join(home, 'config.json'), JSON.stringify({ allowRemoteDocker: true }));
  const repo = makeRepo(t, { athanor: baseConfig });
  const dRemote = fake(t);
  assert.equal((await run({ cwd: repo, docker: dRemote.docker, prefix: uniquePrefix() })).outcome, 'pass');
  assert.deepEqual([callsOf(dRemote.calls(), 'ps').length + callsOf(dRemote.calls(), 'images').length, existsSync(join(home, 'last-prune'))], [0, false]);

  const h = isolate(t);
  const dInt = fake(t, { run: heldOpen() });
  const stop = new AbortController();
  const pending = run({ cwd: repo, docker: dInt.docker, prefix: uniquePrefix(), signal: stop.signal });
  await until('container started', () => callsOf(dInt.calls(), 'run').length > 0);
  stop.abort();
  assert.deepEqual([(await pending).outcome, callsOf(dInt.calls(), 'ps').length], ['interrupted', 0]);

  const dErr = fake(t, { buildFails: true });
  assert.deepEqual([(await run({ cwd: repo, docker: dErr.docker, prefix: uniquePrefix() })).outcome, callsOf(dErr.calls(), 'ps').length], ['error', 0]);

  const prefix = uniquePrefix();
  const holder = await acquire({ prefix, limit: 1, info: { pid: process.pid, started: Date.now(), repo: 'r' } });
  t.after(() => holder!.release());
  writeFileSync(join(h, 'config.json'), JSON.stringify({ maxRuns: 1 }));
  const dBusy = fake(t);
  assert.deepEqual([(await run({ cwd: repo, docker: dBusy.docker, prefix, maxWaitMs: 1 })).outcome, callsOf(dBusy.calls(), 'ps').length, existsSync(join(h, 'last-prune'))], ['busy', 0, false]);
});

test('MA5 post-run clean-up never alters outcome, exitCode, or RunResult fields, and prints at most one sanitized line on failure', async (t) => {
  const home = isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const dFail = fake(t, { run: { exitCode: 7 } });
  dFail.addImage(`athanor:${hex('c')}`);
  mark(home, hex('c'), 60);
  const failRes = await run({ cwd: repo, docker: dFail.docker, prefix: uniquePrefix() });
  assert.deepEqual([failRes.outcome, failRes.exitCode], ['fail', 7]);
  assert.deepEqual(Object.keys(failRes), ['schema', 'image', 'snapshot', 'untrackedLeftOut', 'waitedMs', 'slot', 'ranMs', 'outcome', 'exitCode']);
  assert.deepEqual(callsOf(dFail.calls(), 'rmi').map((c) => c.args.at(-1)), [`athanor:${hex('c')}`]);

  isolate(t);
  const dErr = fake(t, { psFails: true, psFailText: 'ssh -l secretuser alice@box.example failed\x1b[31m\nsecond line' });
  const errLines: string[] = [];
  const errRes = await run({ cwd: repo, docker: dErr.docker, prefix: uniquePrefix(), onProgress: (l) => errLines.push(l) });
  const shown = errLines.filter((l) => l.includes('clean-up'));
  assert.deepEqual([errRes.outcome, errRes.exitCode, errRes.next, shown.length], ['pass', 0, undefined, 1]);
  assert.match(shown[0]!, /^automatic clean-up failed \(/);
  assert.equal(/secretuser|alice@|\x1b|\n/.test(shown[0]!), false);

  await t.test('unwritable last-prune leaves outcome intact and leaks no host path', async (t) => {
    const h = isolate(t);
    try { symlinkSync(join(h, 'no-such-dir-ath50', 'target'), join(h, 'last-prune')); } catch { t.skip('symlinks not permitted'); return; }
    const lines: string[] = [];
    const r = await run({ cwd: repo, docker: fake(t).docker, prefix: uniquePrefix(), onProgress: (l) => lines.push(l) });
    const clean = lines.filter((l) => l.includes('clean-up'));
    assert.deepEqual([r.outcome, r.exitCode, clean.length, clean[0]!.includes(h)], ['pass', 0, 1, false]);
    assert.match(clean[0]!, /could not update last-prune/);
  });
});

test('MA6 post-run clean-up runs after slot and run file are freed, stops at its 5-second ceiling on a hung call, and stops quietly on caller abort', async (t) => {
  const home = isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const prefix = uniquePrefix();
  const hold = join(tempDir(t, 'athanor-hold-'), 'release-images');
  const docker = fake(t, { imagesHoldUntil: hold });
  let scheduledMs: number | undefined;
  let fireTimer: (() => void) | undefined;
  const lines: string[] = [];
  const pending = run({ cwd: repo, docker: docker.docker, prefix, cleanupAfter: (ms, fn) => { scheduledMs = ms; fireTimer = fn; return () => {}; }, onProgress: (l) => lines.push(l) });
  await until('cleanup docker images started', () => callsOf(docker.calls(), 'images').length === 1);
  assert.deepEqual([(await ask(prefix, 1)).held, readdirSync(join(home, 'runs')), scheduledMs], [false, [], 5000]);
  fireTimer!();
  const r = await comes('run to return after 5 s ceiling', pending);
  const clean = lines.filter((l) => l.includes('clean-up'));
  assert.deepEqual([r.outcome, r.exitCode, clean.length], ['pass', 0, 1]);
  assert.match(clean[0]!, /stopped after 5 s/);

  isolate(t);
  const dAbort = fake(t, { imagesHoldUntil: hold });
  const stop = new AbortController();
  const abortLines: string[] = [];
  const p2 = run({ cwd: repo, docker: dAbort.docker, prefix: uniquePrefix(), signal: stop.signal, cleanupAfter: () => () => {}, onProgress: (l) => abortLines.push(l) });
  await until('cleanup docker images started', () => callsOf(dAbort.calls(), 'images').length === 1);
  stop.abort();
  const r2 = await comes('run to return after caller abort', p2);
  assert.deepEqual([r2.outcome, r2.exitCode, abortLines.filter((l) => l.includes('clean-up'))], ['pass', 0, []]);
});
