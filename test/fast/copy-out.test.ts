// Copying a command's outputs out of the stopped container (M10 to M15, M17, V3,
// V4; ADR 0023, ADR 0038, ADR 0050). The fake Docker serves tar streams built in tar.ts.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { run } from '#dist/index.js';
import type { RunOptions, RunResult } from '#dist/index.js';
import { parseArgs } from '#dist/cli.js';
import { checkOutputTarget, CopyError, copyOut, COPY_TIME_MS, MAX_ENTRIES } from '#dist/copy-out.js';
import type { CopyRequest } from '#dist/copy-out.js';
import { testPrograms } from '#dist/proc.js';
import type { TestProgram } from '#dist/proc.js';
import type { Call, Fake } from '../helpers.ts';
import { baseConfig, callsOf, collector, fake, gitState, heldOpen, isolate, makeRepo, said, tempDir, uniquePrefix, withCommands } from '../helpers.ts';
import { comes, until } from '../wait.ts';
import { buildTar, paxRecord } from '../tar.ts';
import type { TarSpec } from '../tar.ts';

const report = (outputs: unknown) => withCommands({ test: ['true'], report: { argv: ['true'], outputs } });
const reportRepo = (t: TestContext, outputs: unknown = ['out']): string => makeRepo(t, { athanor: report(outputs) });
const served = (tar: Buffer | TarSpec[]) => ({ tar: (Array.isArray(tar) ? buildTar(tar) : tar).toString('base64') });

interface Copying {
  repo?: string;
  outputs?: string[];
  // What docker cp serves for each output, by its path under the work folder.
  cp?: Record<string, unknown>;
  // How the container run goes.
  plan?: Record<string, unknown>;
  options?: RunOptions;
}

// One run of the report command that copies into a folder not made yet.
function copying(t: TestContext, { repo, outputs = ['out'], cp = {}, plan = {}, options = {} }: Copying) {
  const cwd = repo ?? reportRepo(t, outputs);
  const parent = tempDir(t, 'athanor-out-');
  const dir = join(parent, 'report');
  const docker = fake(t, { run: plan, cp });
  const lines: string[] = [];
  const stderr = collector();
  const result = run({
    cwd, name: 'report', output: dir, docker: docker.docker, prefix: uniquePrefix(), stderr, onProgress: (l) => lines.push(l), ...options,
  });
  return { result, repo: cwd, parent, dir, docker, lines, stderr };
}

// The copy alone, of one output "out" into the new folder "report", with a
// stand-in for docker cp.
function copyAlone(t: TestContext, program: TestProgram | string[], over: Partial<CopyRequest> = {}) {
  const name = `athanor-cp-${uniquePrefix()}`;
  if (typeof program === 'function') testPrograms.set(name, program);
  t.after(() => { testPrograms.delete(name); });
  const lines: string[] = [];
  const target = checkOutputTarget('report', tempDir(t));
  const copied = copyOut({
    docker: typeof program === 'function' ? [name] : program, env: process.env, id: 'a', work: '/w', outputs: ['out'], target,
    maxBytes: 1024 * 1024, maxEntries: 100, timeMs: COPY_TIME_MS, onProgress: (l) => lines.push(l), ...over,
  });
  return { copied, target, lines };
}

const sends = (tar: Buffer): TestProgram => async (_argv, io) => {
  await new Promise<void>((done) => io.stdout.write(tar, done));
  return 0;
};

// Replaces a file system call the copy makes, for one test.
function replaceCall(t: TestContext, name: 'writeFileSync' | 'unlinkSync', call: (real: (...args: any[]) => void, ...args: any[]) => void): void {
  const real = fs[name] as (...args: any[]) => void;
  const mocked = t.mock.method(fs, name, ((...args: any[]) => call(real, ...args)) as never);
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
}

const diskSays = (code: string): Error => Object.assign(new Error(`${code}: made up`), { code });

const containersLeft = (docker: Fake): number => readdirSync(join(docker.dir, 'containers')).length;

function assertSetupError(result: RunResult, calls: Call[], pattern = /./): void {
  assert.equal(result.outcome, 'error', JSON.stringify(result));
  assert.equal(result.exitCode, 125);
  assert.match(said(result), pattern);
  assert.equal(calls.length, 0, 'no Docker call at all');
}

// The copy was refused: the test's exit is kept, and nothing it made is left.
function assertCopyRefused(result: RunResult, c: { parent: string; docker: Fake }, { says = /./, testExit = 0 }: { says?: RegExp; testExit?: number } = {}): void {
  assert.equal(result.outcome, 'error', JSON.stringify(result));
  assert.equal(result.exitCode, 125);
  assert.equal(result.testExitCode, testExit);
  assert.equal('outputs' in result, false);
  assert.match(said(result), says);
  assert.deepEqual(readdirSync(c.parent), [], 'nothing the copy made is left');
  assert.equal(containersLeft(c.docker), 0, 'the container is gone');
}

test('M10 a bad outputs list exits 125 before any Docker call, naming commands.<name>.outputs', async (t) => {
  const bad: unknown[] = [
    'out', [3], { out: true },
    ['/etc'], ['C:/x'], ['C:x'], ['a\\b'], [''], ['a//b'], ['a/'], ['.'], ['./a'], ['a/../b'], ['..'],
    ['.git'], ['a/.GIT/b'], ['.g\u0131t'], ['a:b'], ['NUL'], ['a/com1.txt'], ['LPT\u00b9'], ['aux .log'], ['a.'], ['a./b'], ['a '], ['a*'], ['a<b'], ['a>b'], ['a"b'], ['a|b'], ['CONIN$'], ['conout$ .txt'],
    ['a\nb'], ['a\u0085b'], ['a\u202eb'], ['a\u2028b'],
    ['a', 'a'], ['a', 'a/b'], ['a/b/c', 'a'], ['Reports', 'reports'], ['A', 'a/b'],
  ];
  for (const outputs of bad) {
    await t.test(JSON.stringify(outputs), async (t) => {
      isolate(t);
      const docker = fake(t);
      // The run is the default command, but every command gets the check.
      const result = await run({ cwd: reportRepo(t, outputs), docker: docker.docker, prefix: uniquePrefix() });
      assertSetupError(result, docker.calls(), /commands\.report\.outputs/);
      assert.doesNotMatch(said(result), /[\p{Cc}\p{Cf}\u2028\u2029]/u, 'no control character is shown raw');
    });
  }
  await t.test('plain paths are taken', async (t) => {
    isolate(t);
    const outputs = ['A/x', 'a/y', 'Ma\u00dfe', 'Masse', 'out', 'reports/a', 'reports/ab', '.cache', 'console', 'com10', 'a b', '\u00e9t\u00e9'];
    const result = await run({ cwd: reportRepo(t, outputs), docker: fake(t).docker, prefix: uniquePrefix() });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    const none = await run({ cwd: reportRepo(t, []), docker: fake(t).docker, prefix: uniquePrefix() });
    assert.equal(none.outcome, 'pass', JSON.stringify(none));
  });
});

test('M11 a bad --output exits 125 before any Docker call and creates nothing', async (t) => {
  // Each row makes its case in an empty folder and returns the --output value.
  const rows: { name: string; output: (dir: string) => string; options?: RunOptions }[] = [
    { name: 'a command with no outputs', output: (d) => join(d, 'new'), options: { name: 'test' } },
    { name: 'the -- form', output: (d) => join(d, 'new'), options: { name: undefined, command: ['true'] } },
    { name: 'a folder that exists', output: (d) => { mkdirSync(join(d, 'x')); return join(d, 'x'); } },
    { name: 'a file', output: (d) => { writeFileSync(join(d, 'x'), ''); return join(d, 'x'); } },
    { name: 'a dangling link', output: (d) => { symlinkSync(join(d, 'gone'), join(d, 'x'), 'junction'); return join(d, 'x'); } },
    { name: 'an empty name', output: () => '' },
    { name: 'a missing parent', output: (d) => join(d, 'no', 'new') },
    { name: 'a parent that is a file', output: (d) => { writeFileSync(join(d, 'x'), ''); return join(d, 'x', 'new'); } },
    { name: 'a folder named .git', output: (d) => join(d, '.git') },
    { name: 'a folder named .GIT', output: (d) => join(d, '.GIT') },
    { name: 'a folder in .git', output: (d) => { mkdirSync(join(d, '.git', 'a'), { recursive: true }); return join(d, '.git', 'a', 'new'); } },
    { name: 'a folder in .git through a link', output: (d) => { mkdirSync(join(d, '.git')); symlinkSync(join(d, '.git'), join(d, 'x'), 'junction'); return join(d, 'x', 'new'); } },
    { name: 'a name no file system takes', output: (d) => join(d, 'a\0b') },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = reportRepo(t);
      const dir = tempDir(t);
      const output = row.output(dir);
      const before = readdirSync(dir, { recursive: true }).sort();
      const docker = fake(t);
      const result = await run({ cwd: repo, name: 'report', output, docker: docker.docker, prefix: uniquePrefix(), ...row.options });
      assertSetupError(result, docker.calls());
      assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), before, 'nothing was made');
    });
  }
  await t.test('no folder after the flag', () => {
    assert.throws(() => parseArgs(['run', 'report', '--output']), /--output/);
    assert.throws(() => parseArgs(['run', 'report', '--output', '--json']), /--output/);
  });
  await t.test('maxOutputMegabytes in a repo configuration', async (t) => {
    isolate(t);
    const docker = fake(t);
    const repo = makeRepo(t, { athanor: { ...baseConfig, maxOutputMegabytes: 5 } });
    assertSetupError(await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix() }), docker.calls(), /maxOutputMegabytes/);
  });
  for (const value of [0, -1, 1.5, '5']) {
    await t.test(`maxOutputMegabytes ${JSON.stringify(value)} in the machine configuration`, async (t) => {
      const home = isolate(t);
      writeFileSync(join(home, 'config.json'), JSON.stringify({ maxOutputMegabytes: value }));
      const docker = fake(t);
      assertSetupError(await run({ cwd: reportRepo(t), docker: docker.docker, prefix: uniquePrefix() }), docker.calls(), /maxOutputMegabytes/);
    });
  }
});

test('M12 outputs are copied by the container\'s ID, after its exit is read and before it goes', async (t) => {
  // Every byte value, and a size that is no multiple of a tar block.
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  await t.test('files land byte for byte, under the output\'s own path', async (t) => {
    isolate(t);
    const long = `out/${'d'.repeat(60)}/${'e'.repeat(60)}.txt`;
    const c = copying(t, {
      outputs: ['out', 'deep/er/one.txt', 'gone'],
      cp: {
        out: served([
          { name: 'out/', type: '5' }, { name: 'out/all.bin', content: bytes }, { name: 'out/empty' },
          { name: 'out/sub/', type: '5' }, { name: 'out/sub/none/', type: '5' }, { name: 'sub/b.txt', prefix: 'out', content: 'b' },
          { name: 'short', pax: { path: long, size: '4', mtime: '1.5' }, content: 'long', sizeField: '00000000000\0' },
          { name: `out/${'g'.repeat(120)}`, gnuLong: true, content: 'gnu' },
          { name: 'out/form', magic: 'ustar  ', prefix: 'not a prefix here' },
        ]),
        'deep/er/one.txt': served([{ name: 'one.txt', content: 'one' }]),
      },
    });
    const result = await c.result;
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(result.outputs, { dir: c.dir, files: 7, bytes: 1000 + 0 + 1 + 4 + 3 + 3, skipped: 0, missing: ['gone'] });
    assert.deepEqual(readFileSync(join(c.dir, 'out', 'all.bin')), bytes);
    assert.equal(readFileSync(join(c.dir, 'out', 'sub', 'b.txt'), 'utf8'), 'b');
    assert.equal(readFileSync(join(c.dir, ...long.split('/')), 'utf8'), 'long');
    assert.equal(readFileSync(join(c.dir, 'out', 'g'.repeat(120)), 'utf8'), 'gnu');
    assert.equal(readFileSync(join(c.dir, 'deep', 'er', 'one.txt'), 'utf8'), 'one');
    assert.deepEqual(readdirSync(join(c.dir, 'out', 'sub', 'none')), [], 'an empty folder is made');

    const calls = c.docker.calls().filter((k) => !k.finished);
    const ran = callsOf(calls, 'run')[0]!;
    // Up to the container's removal; the daily clean-up may call Docker after it.
    const after = calls.slice(calls.indexOf(ran) + 1, calls.indexOf(callsOf(calls, 'rm').at(-1)!) + 1);
    assert.deepEqual(after.map((k) => k.args[0]), ['inspect', 'cp', 'cp', 'cp', 'rm']);
    const id = after.at(-1)!.args.at(-1)!;
    assert.match(id, /^[0-9a-f]{64}$/, 'the container is removed by its ID');
    assert.deepEqual(callsOf(after, 'cp').map((k) => k.args), ['out', 'deep/er/one.txt', 'gone'].map((o) => ['cp', `${id}:/root/work/${o}`, '-']));
    assert.ok(ran.env?.context, 'the run\'s context is pinned');
    for (const k of callsOf(after, 'cp')) assert.deepEqual(k.env, ran.env);
  });
  await t.test('a relative folder is taken from the run\'s folder, and no message shows its full path', async (t) => {
    isolate(t);
    const repo = reportRepo(t);
    const cwd = join(repo, 'sub');
    mkdirSync(cwd);
    const good = copying(t, { repo, cp: { out: served([{ name: 'out', content: 'x' }]) }, options: { cwd, output: 'report' } });
    const result = await good.result;
    assert.equal(result.outputs?.dir, 'report', JSON.stringify(result));
    assert.equal(readFileSync(join(cwd, 'report', 'out'), 'utf8'), 'x');
    const again = copying(t, { repo, options: { cwd, output: 'report' } });
    const refused = copying(t, { repo, cp: { out: served([{ name: 'out/..' }]) }, options: { cwd, output: 'other' } });
    for (const c of [good, again, refused]) {
      const text = [...c.lines, JSON.stringify(await c.result)].join('\n');
      assert.ok(!text.includes(repo) && !text.includes(JSON.stringify(repo).slice(1, -1)), text);
    }
    assert.equal((await again.result).outcome, 'error');
    assert.equal((await refused.result).outcome, 'error');
  });
  await t.test('a file system error does not show the full path', async (t) => {
    // The folder's parent goes after the check, before the copy.
    const parent = tempDir(t);
    mkdirSync(join(parent, 'made'));
    const target = { ...checkOutputTarget(join('made', 'x'), parent), path: join(parent, 'gone', 'x') };
    const copy = copyOut({
      docker: ['unused'], env: {}, id: 'a', work: '/w', outputs: ['out'], target, maxBytes: 1, maxEntries: 1, timeMs: COPY_TIME_MS, onProgress: () => {},
    });
    await assert.rejects(copy, (e: Error) => e instanceof CopyError && !e.message.includes(parent));
  });
  await t.test('after a failing test the files land and the exit code stays the test\'s own', async (t) => {
    isolate(t);
    const c = copying(t, { plan: { exitCode: 3 }, cp: { out: served([{ name: 'out', content: 'x' }]) } });
    const result = await c.result;
    assert.deepEqual([result.outcome, result.exitCode, result.outputs?.files], ['fail', 3, 1], JSON.stringify(result));
    assert.equal('testExitCode' in result, false);
    assert.equal(readFileSync(join(c.dir, 'out'), 'utf8'), 'x');
  });
  for (const size of [1, 513]) {
    await t.test(`a stream that comes ${size} bytes at a time`, async (t) => {
      const tar = buildTar([{ name: 'out/', type: '5' }, { name: 'x', pax: { path: 'out/all.bin' }, content: bytes }, { name: 'out/b', content: 'b' }]);
      const { copied, target } = copyAlone(t, async (_argv, io) => {
        for (let at = 0; at < tar.length; at += size) await new Promise<void>((done) => io.stdout.write(tar.subarray(at, at + size), done));
        return 0;
      });
      assert.deepEqual(await copied, { files: 2, bytes: 1001, skipped: 0, missing: [] });
      assert.deepEqual(readFileSync(join(target.path, 'out', 'all.bin')), bytes);
    });
  }
});

test('M13 a tar that breaks a name rule, the format or a cap ends in error, and all it made is removed', async (t) => {
  const first: TarSpec[] = [{ name: 'out/', type: '5' }, { name: 'out/ok/', type: '5' }, { name: 'out/ok/a', content: 'a' }];
  const good = buildTar(first);
  const noEnd = buildTar(first, { end: false });
  // The two bytes of a letter swapped: the same checksum, and no longer UTF-8.
  const notUtf8 = buildTar([{ name: 'out/\u00e9' }]);
  notUtf8.set([0xa9, 0xc3], 4);
  const rows: { name: string; tar: Buffer | TarSpec[] }[] = [
    ...['out/../x', 'out//x', 'out/./x', 'out/.git/config', 'out/.GIT', 'out/a\\b', 'out/a\u001bb', 'out/a\u202eb', 'out/a:b', 'out/a?', 'out/a.', 'out/a ', 'out/NUL.txt', 'out/com1', 'out/']
      .map((name) => ({ name: `the name ${JSON.stringify(name)}`, tar: [...first, { name }] })),
    { name: 'a hard link with a bad name', tar: [...first, { name: 'out/a:b', type: '1', linkname: 'out/ok/a' }] },
    { name: 'a bad PAX path', tar: [...first, { name: 'out/x', pax: { path: 'out/../../x' } }] },
    { name: 'a bad GNU long name', tar: [...first, { name: `out/${'a'.repeat(120)}/../x`, gnuLong: true }] },
    { name: 'a name that is not UTF-8', tar: notUtf8 },
    { name: 'a name outside the output', tar: [...first, { name: 'other/x' }] },
    { name: 'names that differ only in case', tar: [...first, { name: 'out/ok/A' }] },
    { name: 'folders that differ only in case', tar: [...first, { name: 'out/OK/b' }] },
    { name: 'a file twice', tar: [...first, { name: 'out/ok/a' }] },
    { name: 'a file where a folder is', tar: [...first, { name: 'out/ok' }] },
    { name: 'a folder where a file is', tar: [...first, { name: 'out/ok/a/b' }] },
    { name: 'a bad checksum', tar: [...first, { name: 'out/x', badChecksum: true }] },
    { name: 'a bad size', tar: [...first, { name: 'out/x', sizeField: '0000000009z\0' }] },
    ...['7', 'g', 'S'].map((type) => ({ name: `an entry of type ${type}`, tar: [...first, { name: 'out/x', type }] })),
    { name: 'a folder with a size', tar: [...first, { name: 'out/x', type: '5', content: 'x' }] },
    { name: 'a PAX length that is wrong', tar: [...first, { name: 'out/x', pax: ['99 path=out/y\n'] }] },
    { name: 'a PAX record with no newline', tar: [...first, { name: 'out/x', pax: ['13 comment=xy'] }] },
    { name: 'a PAX header over 1 MiB', tar: [...first, { name: 'out/x', pax: { comment: 'x'.repeat(1024 * 1024) } }] },
    { name: 'a name over 4096 bytes', tar: [...first, { name: 'x', type: '1', pax: { path: `out/${'x'.repeat(4096)}` } }] },
    { name: 'a header in another format', tar: [...first, { name: 'out/x', magic: 'tar' }] },
    { name: 'a PAX record with no key', tar: [...first, { name: 'out/x', pax: ['5 abc\n'] }] },
    { name: 'a PAX size that is no number', tar: [...first, { name: 'out/x', pax: [paxRecord('size', '-1')] }] },
    { name: 'a file cut short', tar: [...first, { name: 'out/x', content: 'x', declaredSize: 5000 }] },
    { name: 'no end', tar: noEnd },
    { name: 'half an end', tar: good.subarray(0, -512) },
    { name: 'data after the end', tar: Buffer.concat([good, noEnd]) },
    { name: 'data after half an end', tar: Buffer.concat([good.subarray(0, -512), noEnd]) },
    { name: 'a PAX header with no entry', tar: Buffer.concat([noEnd, buildTar([{ name: '', pax: { path: 'out/x' } }], { end: false }).subarray(0, 1024), Buffer.alloc(1024)]) },
    { name: 'nothing at all', tar: Buffer.alloc(0) },
  ];
  await t.test('in the format and the names', async (t) => {
    isolate(t);
    const repo = reportRepo(t, ['before', 'out']);
    const state = gitState(repo);
    // Each row adds one fault to this stream, which copies whole.
    const sound = await copying(t, { repo, cp: { before: served([{ name: 'before' }]), out: served(good) } }).result;
    assert.equal(sound.outputs?.files, 2, JSON.stringify(sound));
    for (const row of rows) {
      await t.test(row.name, async (t) => {
        // The output before it was copied whole, and goes too.
        const cp = { before: served([{ name: 'before', content: 'x' }]), out: served(row.tar) };
        const c = copying(t, { repo, cp, plan: { exitCode: 4 } });
        assertCopyRefused(await comes('the run to end', c.result), c, { testExit: 4 });
      });
    }
    assert.deepEqual(gitState(repo), state, 'the repo is unchanged');
  });
  await t.test('a refusal ends docker cp at once', async (t) => {
    isolate(t);
    const c = copying(t, { cp: { out: { ...served([{ name: 'out/..' }]), lingerMs: 600_000 } } });
    assertCopyRefused(await comes('the run to end', c.result), c);
    assert.equal(c.docker.calls().some((k) => k.finished), false, 'docker cp did not end by itself');
  });
  await t.test('the size cap counts the content of all outputs, a hard link\'s copy included', async (t) => {
    const home = isolate(t);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxOutputMegabytes: 1 }));
    const half = Buffer.alloc(512 * 1024);
    const a = served([{ name: 'a', content: half }]);
    const under = copying(t, { outputs: ['a', 'b'], cp: { a, b: served([{ name: 'b', content: half }]) } });
    assert.equal((await under.result).outputs?.bytes, 1024 * 1024, 'the headers count for nothing');
    const over = [
      served([{ name: 'b/x', content: half }, { name: 'b/y', content: 'y' }]),
      served([{ name: 'b/x', content: Buffer.alloc(300 * 1024) }, { name: 'b/y', type: '1', linkname: 'b/x' }]),
    ];
    for (const b of over) {
      const c = copying(t, { outputs: ['a', 'b'], cp: { a, b } });
      assertCopyRefused(await c.result, c);
    }
  });
  await t.test('a file is refused from its header, before any of it is written', async (t) => {
    let writes = 0;
    replaceCall(t, 'writeFileSync', (real, ...args) => { writes++; real(...args); });
    const { copied, target } = copyAlone(t, sends(buildTar([{ name: 'out', content: 'x', declaredSize: 2 * 1024 * 1024 }])));
    await assert.rejects(copied, CopyError);
    assert.equal(writes, 0);
    assert.equal(existsSync(target.path), false);
  });
  await t.test('the entry cap counts each file, folder and skipped entry of all outputs once', async (t) => {
    isolate(t);
    const cp = {
      // Four: three folders and the file, though the tar names one folder, twice.
      a: served([{ name: 'a/', type: '5' }, { name: 'a/', type: '5' }, { name: 'x', pax: { path: 'a/b/c/f' } }]),
      b: served([{ name: 'b/', type: '5' }, { name: 'b/l', type: '2' }]),
    };
    const under = copying(t, { outputs: ['a', 'b'], cp, options: { maxOutputEntries: 6 } });
    assert.equal((await under.result).outcome, 'pass');
    const over = copying(t, { outputs: ['a', 'b'], cp, options: { maxOutputEntries: 5 } });
    assertCopyRefused(await over.result, over);
    assert.equal(MAX_ENTRIES, 100_000);
  });
  await t.test('a write that stops partway', async (t) => {
    replaceCall(t, 'writeFileSync', (real, file, data) => {
      real(file, data.subarray(0, 10));
      throw diskSays('ENOSPC');
    });
    const { copied, target, lines } = copyAlone(t, sends(buildTar([{ name: 'out', content: 'x'.repeat(100) }])));
    await assert.rejects(copied, CopyError);
    assert.equal(existsSync(target.path), false);
    assert.deepEqual(lines, []);
  });
  const badEnd = buildTar([{ name: 'out/a' }, { name: 'out/b' }, { name: 'out/..' }]);
  await t.test('a removal that fails is tried again', async (t) => {
    const held = new Set<string>();
    replaceCall(t, 'unlinkSync', (real, path) => {
      if (!held.has(path)) { held.add(path); throw diskSays('EBUSY'); }
      real(path);
    });
    const { copied, target, lines } = copyAlone(t, sends(badEnd));
    await assert.rejects(copied, CopyError);
    assert.equal(held.size, 2);
    assert.equal(existsSync(target.path), false);
    assert.deepEqual(lines, []);
  });
  await t.test('a removal that keeps failing names the folder, and the rest goes', async (t) => {
    replaceCall(t, 'unlinkSync', (real, path) => {
      if (path.endsWith('a')) throw diskSays('EBUSY');
      real(path);
    });
    const { copied, target, lines } = copyAlone(t, sends(badEnd));
    await assert.rejects(copied, CopyError);
    assert.deepEqual(readdirSync(join(target.path, 'out')), ['a']);
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /report/);
  });
});

test('M14 a hard link is copied as a file, other links, devices and FIFOs are skipped, and every regular file is copied', async (t) => {
  await t.test('regular files land, and what is no file is skipped and counted, whatever its name', async (t) => {
    isolate(t);
    const kept = ['desktop.ini', 'a.lnk', 'b.url', 'HEAD'];
    const c = copying(t, {
      cp: {
        out: served([
          { name: 'out/', type: '5' }, { name: 'out/objects/', type: '5' }, { name: 'out/refs/', type: '5' },
          { name: 'out/soft', type: '2', linkname: '/etc/passwd' }, { name: 'out/a:b', type: '2' }, { name: 'else/x', type: '2' },
          { name: 'out/char', type: '3' }, { name: 'out/block', type: '4' }, { name: 'out/fifo', type: '6' },
          ...kept.map((name) => ({ name: `out/${name}`, content: name })),
        ]),
      },
    });
    const result = await c.result;
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual([result.outputs?.files, result.outputs?.skipped], [kept.length, 6]);
    assert.deepEqual(readdirSync(join(c.dir, 'out')).sort(), [...kept, 'objects', 'refs'].sort());
    for (const name of kept) assert.equal(readFileSync(join(c.dir, 'out', name), 'utf8'), name);
  });
  await t.test('"ß" and "ss" are different names, unless the host takes them for one', async (t) => {
    isolate(t);
    const pair = ['Ma\u00dfe', 'Masse'];
    const host = tempDir(t);
    for (const name of pair) writeFileSync(join(host, name), '');
    const c = copying(t, { cp: { out: served(pair.map((name) => ({ name: `out/${name}`, content: name }))) } });
    const result = await c.result;
    if (readdirSync(host).length === 1) assertCopyRefused(result, c);
    else for (const name of pair) assert.equal(readFileSync(join(c.dir, 'out', name), 'utf8'), name, JSON.stringify(result));
  });
  await t.test('a hard link to a file of the same output lands as a file', async (t) => {
    isolate(t);
    const long = `out/${'d'.repeat(60)}/${'e'.repeat(60)}`;
    const c = copying(t, {
      outputs: ['deep/out'],
      cp: {
        'deep/out': served([
          { name: 'out/first', content: 'same' }, { name: 'out/again', type: '1', linkname: 'out/first' },
          { name: 'out/more/third', type: '1', linkname: 'out/again' },
          { name: 'x', pax: { path: long }, content: 'long' }, { name: 'out/pax', type: '1', pax: { linkpath: long } },
          { name: '././@LongLink', type: 'K', content: `${long}\0` }, { name: 'out/gnu', type: '1' },
        ]),
      },
    });
    const result = await c.result;
    assert.deepEqual(result.outputs, { dir: c.dir, files: 6, bytes: 24, skipped: 0, missing: [] }, JSON.stringify(result));
    const landed = Object.entries({ first: 'same', again: 'same', 'more/third': 'same', pax: 'long', gnu: 'long' });
    for (const [name, content] of landed) assert.equal(readFileSync(join(c.dir, 'deep', 'out', name), 'utf8'), content);
  });
  await t.test('any other hard link is skipped, counted and named, its name escaped', async (t) => {
    isolate(t);
    const targets = ['out/soft', 'a', '/etc/passwd', '../../secret', ''];
    const c = copying(t, {
      outputs: ['a', 'out'],
      cp: {
        a: served([{ name: 'a', content: 'a' }]),
        out: served([{ name: 'out/soft', type: '2', linkname: 'x' }, ...targets.map((linkname, i) => ({ name: `out/lost${i}\u202e`, type: '1', linkname }))]),
      },
    });
    const result = await c.result;
    assert.deepEqual([result.outputs?.files, result.outputs?.skipped], [1, 1 + targets.length], JSON.stringify(result));
    assert.equal(existsSync(join(c.dir, 'out')), false);
    for (const i of targets.keys()) assert.equal(c.lines.filter((l) => l.includes(`"out/lost${i}\\u{202e}"`)).length, 1, c.lines.join('\n'));
  });
});

test('M15 the copy runs only after a test that ran and exited, and an early end of it leaves nothing', async (t) => {
  const file = served([{ name: 'a', content: 'a' }]);
  const noCopy = (c: ReturnType<typeof copying>): void => {
    assert.equal(callsOf(c.docker.calls(), 'cp').length, 0, 'no docker cp');
    assert.equal(existsSync(c.dir), false);
  };
  await t.test('not after a timeout', async (t) => {
    isolate(t);
    const c = copying(t, { plan: heldOpen(), options: { timeLimitSeconds: 1 } });
    assert.equal((await comes('the run to end', c.result)).outcome, 'timeout');
    noCopy(c);
  });
  await t.test('not after an interrupt', async (t) => {
    isolate(t);
    const stop = new AbortController();
    const c = copying(t, { plan: heldOpen(), options: { signal: stop.signal } });
    await until('the container', () => callsOf(c.docker.calls(), 'run').length > 0);
    stop.abort();
    assert.equal((await comes('the run to end', c.result)).outcome, 'interrupted');
    noCopy(c);
  });
  await t.test('not after an error', async (t) => {
    isolate(t);
    const c = copying(t, { plan: { marker: false } });
    const result = await c.result;
    assert.equal(result.outcome, 'error');
    assert.equal('testExitCode' in result, false, 'no test ran');
    noCopy(c);
  });
  await t.test('an interrupt during the copy', async (t) => {
    isolate(t);
    const stop = new AbortController();
    const c = copying(t, { outputs: ['a', 'b'], cp: { a: file, b: { hang: true } }, options: { signal: stop.signal } });
    await until('the second docker cp', () => callsOf(c.docker.calls(), 'cp').filter((k) => !k.finished).length === 2);
    assert.equal(readFileSync(join(c.dir, 'a'), 'utf8'), 'a', 'the first output is there');
    stop.abort();
    const result = await comes('the run to end', c.result);
    assert.deepEqual([result.outcome, result.exitCode, 'outputs' in result], ['interrupted', 130, false]);
    assert.deepEqual(readdirSync(c.parent), [], 'the folder is gone');
    assert.equal(containersLeft(c.docker), 0, 'the container is gone');
  });
  await t.test('a copy past its time bound', async (t) => {
    isolate(t);
    const c = copying(t, { outputs: ['a', 'b'], cp: { a: file, b: { hang: true } }, options: { copyTimeMs: 100 } });
    assertCopyRefused(await comes('the run to end', c.result), c);
    assert.equal(COPY_TIME_MS, 10 * 60 * 1000);
  });
  await t.test('a failed docker cp is quoted without the ssh login', async (t) => {
    isolate(t);
    const fails = 'error during connect: command [ssh -l alice -- box docker system dial-stdio] has exited: alice@box: Permission denied';
    // The second fails partway through a file, which Windows removes only once it is closed.
    for (const b of [{ fails }, { fails, ...served([{ name: 'b', content: 'b', declaredSize: 5000 }]) }]) {
      const c = copying(t, { outputs: ['a', 'b'], cp: { a: file, b } });
      const result = await c.result;
      assertCopyRefused(result, c, { says: /error during connect.*Permission denied/ });
      assert.doesNotMatch(JSON.stringify(result) + c.lines.join(), /alice/);
    }
  });
  for (const stuck of [false, true]) {
    await t.test(`neither the copy nor the process that called it waits for a docker cp that ${stuck ? 'no signal ends' : 'ignores a polite stop'}`, async (t) => {
      // A program docker cp started holds its output open too.
      const dir = tempDir(t);
      const ids = join(dir, 'ids');
      const stay = "require('node:net').createServer().listen(0, '127.0.0.1')";
      writeFileSync(join(dir, 'cp.mjs'), [
        "import { spawn } from 'node:child_process';", "import { renameSync, writeFileSync } from 'node:fs';", "import { createServer } from 'node:net';",
        "process.on('SIGTERM', () => {});", "createServer().listen(0, '127.0.0.1');",
        `const held = spawn(process.execPath, ['-e', ${JSON.stringify(stay)}], { stdio: ['ignore', 'inherit', 'inherit'], shell: false });`,
        "writeFileSync('ids.part', JSON.stringify([process.pid, held.pid]));", "renameSync('ids.part', 'ids');",
      ].join('\n'));
      writeFileSync(join(dir, 'caller.mjs'), [
        "import { ChildProcess } from 'node:child_process';",
        `import { checkOutputTarget, CopyInterrupted, copyOut } from ${JSON.stringify(import.meta.resolve('#dist/copy-out.js'))};`,
        ...(stuck ? ['ChildProcess.prototype.kill = () => true;'] : []),
        'const stop = new AbortController();',
        "process.once('message', () => { process.disconnect(); stop.abort(); });",
        "copyOut({ docker: [process.execPath, 'cp.mjs'], env: process.env, id: 'a', work: '/w', outputs: ['out'], target: checkOutputTarget('report', '.'),",
        '  maxBytes: 1, maxEntries: 1, timeMs: 600_000, signal: stop.signal, onProgress: () => {},',
        '}).catch((error) => { process.exitCode = error instanceof CopyInterrupted ? 42 : 1; });',
      ].join('\n'));
      const caller = spawn(process.execPath, ['caller.mjs'], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], shell: false });
      const ended = new Promise((resolve) => { caller.once('exit', resolve); });
      await until('the stand-in to start', () => existsSync(ids));
      const [docker, held] = JSON.parse(readFileSync(ids, 'utf8')) as [number, number];
      const alive = (pid: number): boolean => { try { return process.kill(pid, 0); } catch { return false; } };
      t.after(() => { for (const pid of [caller.pid!, docker, held]) try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ } });
      caller.send('stop');
      assert.equal(await comes('the caller to end', ended), 42);
      assert.equal(existsSync(join(dir, 'report')), false);
      // Windows ends a process's children with it.
      if (process.platform !== 'win32') assert.deepEqual([alive(held), stuck && alive(docker)], [true, stuck]);
      if (!stuck) await until('docker cp to be gone', () => !alive(docker));
    });
  }
  await t.test('the time bound runs from the start of the copy, not of each output', async (t) => {
    t.mock.timers.enable();
    // Each output is missing, which calls back; one bound passes on the second call.
    const ticks = [COPY_TIME_MS - 1, 1, 0];
    const { copied } = copyAlone(t, [process.execPath, '-e', "console.error('Could not find the file'); process.exitCode = 1;"], {
      outputs: ['a', 'b', 'c'], onProgress: () => t.mock.timers.tick(ticks.shift()!),
    });
    await assert.rejects(copied, CopyError);
    assert.equal(ticks.length, 1);
  });
  await t.test('a flood of error text is cut', async (t) => {
    const part = 'x'.repeat(64 * 1024);
    const { copied } = copyAlone(t, async (_argv, io) => {
      for (let i = 0; i < 40; i++) await new Promise<void>((done) => io.stderr.write(part, done));
      return 1;
    });
    await assert.rejects(copied, (e: Error) => e instanceof CopyError && e.message.length < 4 * part.length);
  });
  await t.test('an output Docker says is not there is missing, and a line names it', async (t) => {
    isolate(t);
    for (const fails of ['Error response from daemon: Could not find the file /root/work/b in container 0123', 'Error: No such container:path: 0123:/root/work/b']) {
      const c = copying(t, { outputs: ['b', 'a'], cp: { a: file, b: { fails } } });
      const result = await c.result;
      assert.deepEqual([result.outcome, result.outputs?.files, result.outputs?.missing], ['pass', 1, ['b']], JSON.stringify(result));
      assert.equal(c.lines.filter((l) => l.includes('"b"')).length, 1, c.lines.join('\n'));
    }
  });
  await t.test('a container that is gone is a failure, not a missing output', async (t) => {
    isolate(t);
    const c = copying(t, { cp: { out: { fails: 'Error response from daemon: No such container: 0123' } } });
    assertCopyRefused(await c.result, c);
    // Nor is an output Docker began to send.
    const begun = copying(t, { cp: { out: { fails: 'Error response from daemon: Could not find the file /root/work/out in container 0123', ...served([{ name: 'out', content: 'x' }]) } } });
    assertCopyRefused(await begun.result, begun);
  });
});

test('V3 a copy that fails after a memory run keeps both exits, and says how the test ended', async (t) => {
  // The message, with the exits taken out of it.
  const says = new Map<number, string>();
  for (const exitCode of [0, 3, 137]) {
    await t.test(`the container exited ${exitCode}`, async (t) => {
      isolate(t);
      const c = copying(t, { plan: { oom: true, exitCode }, cp: { out: served([{ name: 'out/..' }]) } });
      const result = await c.result;
      assertCopyRefused(result, c, { says: new RegExp(`\\b${exitCode}\\b`), testExit: 137 });
      assert.equal(result.containerExitCode, exitCode);
      says.set(exitCode, said(result).replace(/\d+/g, ''));
    });
  }
  assert.equal(says.get(0), says.get(3), 'the test exited on its own');
  assert.notEqual(says.get(3), says.get(137), 'the memory limit ended it');
});

test('V4 after a memory run in which the test exited 0, the outputs are copied and the outcome stays memory', async (t) => {
  isolate(t);
  const c = copying(t, { plan: { oom: true, exitCode: 0 }, cp: { out: served([{ name: 'out', content: 'x' }]) } });
  const result = await c.result;
  assert.deepEqual([result.outcome, result.exitCode, result.containerExitCode, result.outputs?.files], ['memory', 137, 0, 1], JSON.stringify(result));
  assert.equal(readFileSync(join(c.dir, 'out'), 'utf8'), 'x');
});

test('M17 the work line never reaches the caller, and a copy needs exactly one good one', async (t) => {
  const cp = { out: served([{ name: 'out', content: 'x' }]) };
  for (const output of [true, false]) {
    await t.test(`${output ? 'with' : 'without'} --output`, async (t) => {
      isolate(t);
      const c = copying(t, { cp, plan: { stderr: 'athanor-work /mine\n' }, options: output ? {} : { output: undefined } });
      assert.equal((await c.result).outcome, 'pass');
      assert.equal(c.stderr.text().replace('#1 building fake image\n', ''), 'athanor-work /mine\n', 'only the test\'s own line, from after the marker');
      assert.equal(existsSync(c.dir), output);
    });
  }
  for (const work of [[], ['/root/work', '/root/work'], ['root/work'], [''], ['/a\u001bb'], ['/a\u202eb']]) {
    await t.test(`the work lines ${JSON.stringify(work)}`, async (t) => {
      isolate(t);
      const c = copying(t, { cp, plan: { work } });
      assertCopyRefused(await c.result, c);
      assert.equal(callsOf(c.docker.calls(), 'cp').length, 0, 'nothing is copied');
      assert.doesNotMatch(c.stderr.text(), /athanor-work/);
    });
  }
});
