// A run through the core with a fake Docker and real git: what reaches the
// container, the argument arrays, exit codes and outcomes, and git's state.
// One top-level test per acceptance claim.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync, existsSync, readdirSync, unlinkSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '#dist/index.js';
import type { RunOptions } from '#dist/index.js';
import { ask } from '#dist/slots.js';
import { said,
  makeRepo, isolate, fake, uniquePrefix, baseConfig, callsOf, steadyLabels, collector, tarFile, tarNames, gitState, git, tempDir, writeFiles, heldOpen,
} from '../helpers.ts';
import type { TarEntry, Fake } from '../helpers.ts';
import { until, comes } from '../wait.ts';

const runWith = (t: TestContext, repo: string, docker: Fake, extra: RunOptions = {}) =>
  run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), ...extra });

const lastRunTar = (docker: Fake): TarEntry[] => callsOf(docker.calls(), 'run').at(-1)!.tar!;
const lastBuildTar = (docker: Fake): TarEntry[] => callsOf(docker.calls(), 'build').at(-1)!.tar!;

// The options of a recorded docker run, up to the image tag.
function runOptions(args: string[], tag: string) {
  return args.slice(0, args.indexOf(tag));
}

test('C1 a run builds on first use, streams output, and exits with the command\'s exit code', async (t) => {
  for (const exitCode of [0, 3]) {
    await t.test(`exit ${exitCode}`, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: baseConfig });
      const docker = fake(t, { run: { exitCode, stdout: 'from the test\n', stderr: 'test stderr\n' } });
      const stdout = collector();
      const stderr = collector();
      const result = await runWith(t, repo, docker, { stdout, stderr });
      assert.equal(result.exitCode, exitCode);
      assert.equal(result.outcome, exitCode === 0 ? 'pass' : 'fail');
      assert.equal(result.image!.built, true);
      assert.equal(callsOf(docker.calls(), 'build').length, 1);
      assert.equal(stdout.text(), 'from the test\n');
      assert.equal(stderr.text().includes('test stderr\n'), true);
      assert.equal(stderr.text().includes('athanor-boot-ok'), false, 'the marker is consumed');
    });
  }

  await t.test('a local docker-container builder loads its image into Docker', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const docker = fake(t, { builderDriver: 'docker-container', builderEndpoints: ['unix:///var/run/docker.sock'], loadRequired: true });
    const result = await runWith(t, repo, docker);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.ok(callsOf(docker.calls(), 'build')[0].args.includes('--load'));
    assert.equal(callsOf(docker.calls(), 'build').length, 1);
  });

  await t.test('a repo using the sha256 object format runs, in both snapshot modes', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig, objectFormat: 'sha256', files: { 'a.txt': 'a\n' } });
    writeFileSync(join(repo, 'a.txt'), 'edited\n');
    const docker = fake(t);
    for (const untracked of [false, true]) {
      const result = await runWith(t, repo, docker, { untracked });
      assert.equal(result.outcome, 'pass', JSON.stringify(result));
      assert.equal(tarFile(lastRunTar(docker), 'a.txt'), 'edited\n');
    }
  });
});

test('C2 a second run with unchanged inputs makes no build call', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const first = await runWith(t, repo, docker);
  const second = await runWith(t, repo, docker);
  assert.equal(first.image!.built, true);
  assert.equal(second.image!.built, false);
  assert.equal(second.image!.tag, first.image!.tag);
  assert.equal(callsOf(docker.calls(), 'build').length, 1);
});

test('C3 a clone and a worktree get the same tag; a changed input gives another', async (t) => {
  isolate(t);
  const athanor = { ...baseConfig, inputs: ['package-lock.json'] };
  const repo = makeRepo(t, { athanor, files: { 'package-lock.json': '{"v":1}\n' } });
  const docker = fake(t);
  const original = (await runWith(t, repo, docker)).image!.tag;

  const clone = join(tempDir(t, 'athanor-clone-'), 'c');
  git(repo, ['clone', '-q', repo, clone]);
  const worktree = join(tempDir(t, 'athanor-wt-'), 'w');
  git(repo, ['worktree', 'add', '-q', worktree]);

  assert.match(original, /^athanor:[0-9a-f]{32}$/);
  assert.equal((await runWith(t, clone, docker)).image!.tag, original);
  assert.equal((await runWith(t, worktree, docker)).image!.tag, original);

  writeFileSync(join(repo, 'package-lock.json'), '{"v":2}\n');
  assert.notEqual((await runWith(t, repo, docker)).image!.tag, original);
});

test('RN1 naming another Dockerfile in the same context builds that one, under another tag', async (t) => {
  isolate(t);
  // One file name at two depths, so the path must count and not the name alone.
  const files = { 'two/A': 'FROM alpine:a\n', 'two/b/A': 'FROM alpine:b\n' };
  const outside = tempDir(t, 'athanor-config-');
  writeFiles(outside, files);
  const repo = makeRepo(t, { packageJson: false, files });
  const own = (dockerfile: string) => { writeFileSync(join(repo, 'athanor.json'), JSON.stringify({ ...baseConfig, context: 'two', dockerfile })); return {}; };
  const beside = (dockerfile: string) => {
    const file = join(outside, 'config.json');
    writeFileSync(file, JSON.stringify({ commands: baseConfig.commands, context: { config: 'two' }, dockerfile: { config: dockerfile } }));
    return { config: { file, from: 'flag' as const } };
  };
  for (const [label, name] of [['the repo configuration', own], ['an outside configuration', beside]] as const) {
    await t.test(label, async (t) => {
      const docker = fake(t);
      const a = await runWith(t, repo, docker, name('two/A'));
      const b = await runWith(t, repo, docker, name('two/b/A'));
      for (const r of [a, b]) assert.equal(r.outcome, 'pass', JSON.stringify(r));
      assert.equal(b.image!.built, true, 'the first image is not reused');
      assert.notEqual(b.image!.tag, a.image!.tag);
      const built = callsOf(docker.calls(), 'build').map(({ args }) => args[args.indexOf('-f') + 1]);
      assert.deepEqual(built, ['A', 'b/A']);
      const back = await runWith(t, repo, docker, name('two/A'));
      assert.deepEqual(back.image, { tag: a.image!.tag, built: false }, 'the first tag again');
    });
  }
});

test('C4 an uncommitted edit reaches the container and git\'s state is unchanged', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { 'a.txt': 'committed\n', 'b.txt': 'b\n' } });
  writeFileSync(join(repo, 'a.txt'), 'edited\n');
  writeFileSync(join(repo, 'b.txt'), 'staged\n');
  git(repo, ['add', 'b.txt']);
  git(repo, ['stash', 'push', '-q', '--', 'b.txt']);
  git(repo, ['stash', 'apply', '-q']);
  const before = gitState(repo);
  const docker = fake(t);
  const result = await runWith(t, repo, docker);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  const tar = lastRunTar(docker);
  assert.equal(tarFile(tar, 'a.txt'), 'edited\n');
  assert.equal(tarFile(tar, 'b.txt'), 'staged\n');
  const after = gitState(repo);
  for (const key of ['stash', 'stage', 'status', 'refs']) assert.equal(after[key as keyof typeof after], before[key as keyof typeof before], key);

  await t.test('export-ignore and export-subst do not change what reaches the container', async (t) => {
    const marked = makeRepo(t, {
      athanor: baseConfig,
      files: { '.gitattributes': 'tests/ export-ignore\nver.txt export-subst\n', 'tests/a.test.mjs': 'old\n', 'ver.txt': '$Format:%H$\n' },
    });
    writeFileSync(join(marked, 'tests/a.test.mjs'), 'edited\n');
    const d = fake(t);
    const r = await runWith(t, marked, d);
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(tarFile(lastRunTar(d), 'tests/a.test.mjs'), 'edited\n');
    assert.equal(tarFile(lastRunTar(d), 'ver.txt'), '$Format:%H$\n');
  });
});

test('C5 untracked files are left out and counted by default, included with --untracked; ignored ones never', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { '.gitignore': 'secret.env\n' } });
  writeFiles(repo, { 'new.test.mjs': 'new\n', 'secret.env': 'KEY=1\n' });
  const before = git(repo, ['ls-files', '--stage']);
  const docker = fake(t);

  const plain = await runWith(t, repo, docker);
  assert.equal(plain.untrackedLeftOut, 1);
  assert.equal(plain.snapshot!.untracked, false);
  assert.equal(tarFile(lastRunTar(docker), 'new.test.mjs'), undefined);
  assert.equal(tarFile(lastRunTar(docker), 'secret.env'), undefined);
  assert.equal(git(repo, ['ls-files', '--stage']), before);

  const withUntracked = await runWith(t, repo, docker, { untracked: true });
  assert.equal(withUntracked.snapshot!.untracked, true);
  assert.equal(tarFile(lastRunTar(docker), 'new.test.mjs'), 'new\n');
  assert.equal(tarFile(lastRunTar(docker), 'secret.env'), undefined);
  assert.equal(git(repo, ['ls-files', '--stage']), before);
});

test('RN4 --ignored sends the named files git ignores to the container, and only those', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { '.gitignore': '*.local\nbuild/\n', 'src/a.txt': 'a\n' } });
  writeFiles(repo, { 'src/one.local': 'first\n', 'two.local': 'two\n', 'build/deep/out.js': 'out\n', 'test/three.local': 'three\n', 'new.txt': 'new\n', '[ab].local': 'literal\n', 'a.local': 'a\n' });
  const before = gitState(repo);
  const docker = fake(t);
  const sent = (names: string[]) => names.filter((n) => tarFile(lastRunTar(docker), n) !== undefined);
  const watched = ['src/one.local', 'two.local', 'build/deep/out.js', 'test/three.local', 'new.txt', '[ab].local', 'a.local'];

  const plain = await runWith(t, repo, docker);
  assert.deepEqual(sent(watched), []);

  await t.test('a file from a subfolder and a whole folder, at their content now', async (t) => {
    writeFiles(repo, { 'src/one.local': 'changed\n' });
    const result = await runWith(t, repo, docker, { cwd: join(repo, 'src'), ignored: ['one.local', '../build'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.equal(tarFile(lastRunTar(docker), 'src/one.local'), 'changed\n');
    assert.deepEqual(sent(watched), ['src/one.local', 'build/deep/out.js']);
    assert.equal(tarFile(lastRunTar(docker), 'src/a.txt'), 'a\n', 'the tracked files go too');
    assert.equal(result.untrackedLeftOut, 1, 'new.txt is still left out and counted');
  });

  await t.test('with --untracked, beside the untracked files', async (t) => {
    const result = await runWith(t, repo, docker, { cwd: join(repo, 'src'), untracked: true, ignored: ['../two.local'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(sent(watched), ['two.local', 'new.txt']);
  });

  await t.test('a name that reads as a pattern is taken literally', async (t) => {
    const result = await runWith(t, repo, docker, { ignored: ['[ab].local'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(sent(watched), ['[ab].local']);
  });

  await t.test('an untracked file git does not ignore goes too, and is not counted as left out', async (t) => {
    const result = await runWith(t, repo, docker, { ignored: ['new.txt'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(sent(watched), ['new.txt']);
    assert.equal(result.untrackedLeftOut, 0);
  });

  await t.test('a file under context never reaches the build, and the image tag stays the same', async (t) => {
    const fresh = fake(t);
    const result = await runWith(t, repo, fresh, { ignored: ['test/three.local'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.equal(result.image!.tag, plain.image!.tag);
    assert.equal(tarNames(lastBuildTar(fresh)).some((n) => n.includes('three.local')), false);
    assert.equal(tarFile(lastRunTar(fresh), 'test/three.local'), 'three\n');
  });

  assert.deepEqual(gitState(repo), before, 'the index, refs, stash list, status and objects are unchanged');
});

test('RN4 a path --ignored cannot send whole exits 125 before any container', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { '.gitignore': 'build/\nempty/\n' } });
  writeFiles(repo, { 'build/out.js': 'out\n', 'build/vendor/lib.js': 'lib\n' });
  mkdirSync(join(repo, 'empty'));
  writeFiles(repo, { 'libs/sub/lib.js': 'lib\n', 'libs/other.js': 'other\n' });
  for (const nested of ['build/vendor', 'libs/sub']) {
    git(join(repo, nested), ['init', '-q']);
    git(join(repo, nested), ['add', '.']);
    git(join(repo, nested), ['-c', 'user.name=test', '-c', 'user.email=test@localhost', '-c', 'maintenance.auto=false', 'commit', '-q', '-m', 'nested']);
  }
  // git tracks libs/sub as a submodule: an entry that names its commit.
  git(repo, ['update-index', '--add', '--cacheinfo', `160000,${git(join(repo, 'libs/sub'), ['rev-parse', 'HEAD']).trim()},libs/sub`]);
  git(repo, ['commit', '-q', '-m', 'submodule']);
  const elsewhere = tempDir(t, 'athanor-elsewhere-');
  writeFiles(elsewhere, { 'file.txt': 'elsewhere\n' });
  const rows: [string, string, RegExp][] = [
    ['a path that is not there', 'build/none.js', /build\/none\.js.*doesn't exist/],
    ['a path outside the repo', join(elsewhere, 'file.txt'), /outside/],
    ['an empty folder', 'empty', /empty.*no file/],
    ['git\'s own folder', '.git', /\.git.*no file/],
    ['a file inside another repository', 'build/vendor/lib.js', /lib\.js.*no file/],
    ['a folder that holds another repository', 'build', /build\/vendor.*repository of its own/],
    ['a submodule', 'libs/sub', /libs\/sub.*repository of its own/],
    ['a folder that holds a submodule', 'libs', /libs\/sub.*repository of its own/],
  ];
  for (const [name, path, says] of rows) {
    for (const untracked of [false, true]) {
      await t.test(`${name}, untracked ${untracked}`, async (t) => {
        const docker = fake(t);
        const result = await runWith(t, repo, docker, { untracked, ignored: [path] });
        assert.equal(result.exitCode, 125, JSON.stringify(result));
        assert.match(result.message!, says);
        assert.match(result.next!, /\S/);
        assert.equal(callsOf(docker.calls(), 'run').length, 0);
      });
    }
  }
});

test('RN5 a run sends the files the index holds; one only the last commit holds counts as untracked or ignored', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { 'settings.conf': 'made up\n', 'plain.txt': 'plain\n' } });
  git(repo, ['rm', '-q', '--cached', 'settings.conf', 'plain.txt']);
  writeFiles(repo, { '.gitignore': 'settings.conf\nforced.log\n', 'forced.log': 'forced\n' });
  git(repo, ['add', '.gitignore']);
  git(repo, ['add', '-f', 'forced.log']);
  const before = gitState(repo);
  const docker = fake(t);
  const sent = () => ['settings.conf', 'plain.txt', 'forced.log'].filter((n) => tarFile(lastRunTar(docker), n) !== undefined);

  const plain = await runWith(t, repo, docker);
  assert.equal(plain.outcome, 'pass', JSON.stringify(plain));
  assert.deepEqual(sent(), ['forced.log']);
  assert.equal(plain.untrackedLeftOut, 1, 'plain.txt is counted as untracked');

  const untracked = await runWith(t, repo, docker, { untracked: true });
  assert.equal(untracked.outcome, 'pass', JSON.stringify(untracked));
  assert.deepEqual(sent(), ['plain.txt', 'forced.log']);

  assert.deepEqual(gitState(repo), before);

  // git replace shows HEAD with the index's files; HEAD's own commit holds others.
  const shown = git(repo, ['commit-tree', '-m', 'replacement', git(repo, ['write-tree']).trim()]).trim();
  git(repo, ['replace', 'HEAD', shown]);
  await runWith(t, repo, docker);
  assert.deepEqual(sent(), ['forced.log'], 'with a replaced HEAD');
});

test('C10 a run removes its slot\'s leftover athanor container before starting its own', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const prefix = uniquePrefix();
  docker.addContainer(`${prefix}-slot-1`, { 'athanor.slot': '1' });
  const result = await run({ cwd: repo, docker: docker.docker, prefix });
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  const calls = docker.calls().map((c) => c.args);
  const removeAt = calls.findIndex((a) => a[0] === 'rm' && a.at(-1) === `${prefix}-slot-1`);
  const runAt = calls.findIndex((a) => a[0] === 'run');
  assert.ok(removeAt !== -1 && removeAt < runAt, 'the leftover is removed before the new run');
});

test('C11 V1 a command past the time limit ends with exit 124, no containerExitCode, and its container is gone', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  // The container never ends by itself, so only the host-side timer can end the run.
  const docker = fake(t, { run: heldOpen() });
  const prefix = uniquePrefix();
  const result = await comes('the run to end at its time limit', run({ cwd: repo, docker: docker.docker, prefix, timeLimitSeconds: 1, graceSeconds: 2 }));
  assert.equal(result.outcome, 'timeout');
  assert.equal(result.exitCode, 124);
  assert.equal('containerExitCode' in result, false);
  const args = callsOf(docker.calls(), 'run')[0]!.args;
  assert.ok(args.includes('ATHANOR_GRACE_LIMIT=3'), 'the in-container timer is the limit plus the grace');
  assert.equal(readdirSync(join(docker.dir, 'containers')).length, 0, 'the container is gone');
});

test('C12 an interrupt removes the container, frees the slot and returns 130', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  // The container never ends by itself, so only the interrupt can end the run.
  const docker = fake(t, { run: heldOpen() });
  const prefix = uniquePrefix();
  const controller = new AbortController();
  const stderr = collector();
  const pending = run({ cwd: repo, docker: docker.docker, prefix, signal: controller.signal, stderr });
  await until('the container', () => callsOf(docker.calls(), 'run').length > 0);
  controller.abort();
  const result = await comes('the run to end', pending);
  assert.equal(result.outcome, 'interrupted');
  assert.equal(result.exitCode, 130);
  assert.equal(readdirSync(join(docker.dir, 'containers')).length, 0, 'the container is gone');
  assert.equal((await ask(prefix, 1)).held, false, 'the slot is free');

  await t.test('an interrupt during the image build returns 130, not a build failure', async (t) => {
    isolate(t);
    const cold = makeRepo(t, { athanor: baseConfig });
    // The build runs until it is stopped, and leaves a grandchild holding its output
    // open until the test ends: a run that waited for that output to close would hang.
    const holdDir = tempDir(undefined, 'athanor-hold-');
    const grandchildEnds = join(holdDir, 'end');
    t.after(() => {
      writeFileSync(grandchildEnds, '');
      rmSync(holdDir, { recursive: true, force: true, maxRetries: 5 });
    });
    const d = fake(t, { buildHoldUntil: heldOpen().holdUntil, buildGrandchild: grandchildEnds });
    const c = new AbortController();
    const lines: string[] = [];
    const waiting = run({ cwd: cold, docker: d.docker, prefix: uniquePrefix(), signal: c.signal, onProgress: (l) => lines.push(l) });
    // The build has its grandchild once the fake has recorded the build call.
    await until('the build to start', () => lines.some((l) => /building/.test(l)) && callsOf(d.calls(), 'build').length > 0);
    c.abort();
    const r = await comes('the run to end after the interrupt, with the grandchild still up', waiting);
    assert.equal(r.outcome, 'interrupted', JSON.stringify(r));
    assert.equal(r.exitCode, 130);
    assert.equal(callsOf(d.calls(), 'run').length, 0);
  });
});

test('C16 a command with shell characters reaches the container as the same literal arguments', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const command = ['node', 'x.mjs', 'a; rm -rf /', 'b && c', '$(whoami)', "it's", '"quoted"', 'two words', '`tick`'];
  await runWith(t, repo, docker, { command });
  const args = callsOf(docker.calls(), 'run')[0].args;
  assert.deepEqual(args.slice(args.length - command.length), command);
  assert.equal(args[args.length - command.length - 1], 'athanor', '$0 for sh -c');

});

// The capability options, in order (ADR 0016): drop all, then keep six.
const CAPABILITY_OPTIONS = [
  '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER',
  '--cap-add', 'KILL', '--cap-add', 'SETUID', '--cap-add', 'SETGID',
];

test('K1 the docker run arguments drop every capability and add back exactly six, and no other capability option', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const result = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix() });
  const options = runOptions(callsOf(docker.calls(), 'run')[0].args, result.image!.tag);
  const at = options.indexOf('--cap-drop');
  assert.notEqual(at, -1, 'the capability options are present');
  assert.deepEqual(options.slice(at, at + CAPABILITY_OPTIONS.length), CAPABILITY_OPTIONS);
  assert.deepEqual(options.slice(at - 2, at), ['--security-opt', 'no-new-privileges'], 'right after no-new-privileges');
  assert.equal(options[at + CAPABILITY_OPTIONS.length], '-e', 'before the first -e');
  const capOptions = options.filter((o) => /^--cap-/.test(o) || /^--privileged/.test(o));
  assert.equal(capOptions.length, 7, 'no other capability option');
});

test('C19 P2 U1 athanor passes no host environment value, host folder or socket to the container', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const docker = fake(t);
  const prefix = uniquePrefix();
  const result = await run({ cwd: repo, docker: docker.docker, prefix });
  const options = steadyLabels(runOptions(callsOf(docker.calls(), 'run')[0].args, result.image!.tag));
  // The whole option list, so no flag can slip in under any spelling.
  assert.deepEqual(options, [
    'run', '-i', '--init', '--pull', 'never', '--log-driver', 'none',
    '--name', `${prefix}-slot-1`,
    '--network', 'bridge',
    '--memory', '2g', '--memory-swap', '2g', '--pids-limit', '1024',
    '--security-opt', 'no-new-privileges',
    ...CAPABILITY_OPTIONS,
    '-e', 'ATHANOR_GRACE_LIMIT=1860',
    // Who the run is, for docker ps (ADR 0043): never a path, branch or argument (WH8).
    '--label', 'athanor.slot=1',
    '--label', 'athanor.run=<varies>', '--label', 'athanor.repo=<varies>', '--label', 'athanor.command=test', '--label', 'athanor.started=<varies>',
  ]);
});

// A run with Docker options (ADR 0051) from the repo, the machine file and the
// command line: the options its docker run got, up to the image, and the calls.
interface Given { repo?: string[]; own?: string[]; machine?: string[]; line?: string[] }
async function withDockerOptions(t: TestContext, { repo, own, machine, line }: Given, scenario: Record<string, unknown> = {}, files: Record<string, string> = {}) {
  const home = isolate(t);
  if (machine !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify({ dockerOptions: machine }));
  const docker = fake(t, scenario);
  const commands = own === undefined ? baseConfig.commands : { test: { argv: ['true'], dockerOptions: own } };
  const athanor = { ...baseConfig, commands, ...(repo !== undefined ? { dockerOptions: repo } : {}) };
  const result = await runWith(t, makeRepo(t, { athanor, files }), docker, { dockerOptions: line });
  const calls = docker.calls();
  const started = callsOf(calls, 'run')[0];
  return { result, calls, options: started === undefined ? [] : runOptions(started.args, result.image!.tag) };
}

test('RN6 RN8 Docker options follow athanor\'s defaults: the repo\'s, the command\'s own, the machine\'s, then the command line\'s; the grace limit and labels come last', async (t) => {
  const { result, options } = await withDockerOptions(t, { repo: ['--volume=cache:/c', '--pids-limit=40'], own: ['--pids-limit=45'], machine: ['--pids-limit=50'], line: ['--pids-limit=60', '--network=none', '--privileged'] });
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  const at = options.indexOf('--volume=cache:/c');
  assert.deepEqual(options.slice(at, at + 9), ['--volume=cache:/c', '--pids-limit=40', '--pids-limit=45', '--pids-limit=50', '--pids-limit=60', '--network=none', '--privileged', '-e', 'ATHANOR_GRACE_LIMIT=1860']);
  assert.ok(options.indexOf('--pids-limit') < at, 'after the default');
  assert.ok(options.indexOf('--label') > at, 'before the labels');
});

test('RN7 a network, a memory or a dropped capability given as a Docker option takes the place of athanor\'s own', async (t) => {
  const networks = (options: string[]) => options.filter((o) => /^--net|^bridge$/.test(o));
  const added = (options: string[]) => options.filter((_, i) => options[i - 1] === '--cap-add');
  await t.test('either spelling of a network replaces bridge, and the last place that names one wins', async (t) => {
    assert.deepEqual(networks((await withDockerOptions(t, { repo: ['--net=host'] })).options), ['--net=host']);
    assert.deepEqual(networks((await withDockerOptions(t, { repo: ['--net=host'], machine: ['--network=a', '--network=b'] })).options), ['--network=a', '--network=b']);
    assert.deepEqual(networks((await withDockerOptions(t, { repo: ['--net=host'], machine: ['--network=a'], line: ['--network=none'] })).options), ['--network=none']);
  });
  await t.test('the last memory sets the swap value too', async (t) => {
    const { options } = await withDockerOptions(t, { repo: ['--memory=3g'], line: ['--memory=4g'] });
    assert.equal(options[options.indexOf('--memory-swap') + 1], '4g');
  });
  await t.test('a dropped capability is not added back, in any spelling', async (t) => {
    const { options } = await withDockerOptions(t, { line: ['--cap-drop=cap_chown', '--cap-drop=KILL'] });
    assert.deepEqual(added(options), ['DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID']);
    assert.deepEqual(added((await withDockerOptions(t, { line: ['--cap-drop=all'] })).options), []);
  });
});

test('RN9 an option that breaks a run, or one not in long form, exits 125 before any Docker call, naming where it was set', async (t) => {
  const refused = ['--name=x', '--detach', '--interactive=false', '--tty', '--rm', '--restart=always', '--pid=host'];
  for (const option of [...refused, 'alpine', 'alpine--x', '-it', '--', '--network none', '']) {
    await t.test(option || 'an empty entry', async (t) => {
      const places: [Given, RegExp][] = [[{ repo: [option] }, /package\.json/], [{ own: [option] }, /commands\.test in .*package\.json/], [{ machine: [option] }, /config\.json/], [{ line: [option] }, /command line/]];
      for (const [given, place] of places) {
        const { result, calls } = await withDockerOptions(t, given);
        assert.equal(result.exitCode, 125);
        assert.deepEqual(calls, []);
        assert.ok(said(result).includes(refused.includes(option) ? option.split('=')[0]! : 'long form'), said(result));
        assert.match(said(result), place);
      }
    });
  }
});

test('RN10 when the test never starts, the message names the Docker options in use, without their values', async (t) => {
  // Far larger than a pipe buffer, so git archive is still writing when the input closes.
  const files = { 'big.bin': 'x'.repeat(4 * 1024 * 1024) };
  for (const [run, why] of [[{ marker: false, exitCode: 0 }, /start marker/], [{ marker: false, exitCode: 1, skipStdin: true }, /git archive/], [{ runFails: true, marker: false }, /docker run failed/]] as const) {
    const { result } = await withDockerOptions(t, { repo: ['--read-only', '--env=TOKEN=hush'], line: ['--env=B=1'] }, { run }, files);
    assert.match(result.message!, why);
    assert.match(result.message!, /Docker options in use \(--read-only, --env\)/);
    assert.ok(!said(result).includes('hush'));
    assert.doesNotMatch((await withDockerOptions(t, {}, { run }, files)).result.message!, /Docker options/);
  }
});

test('C21 C30 a run changes no file\'s content, adds no file or git object outside the state folder, and leaves no temporary index behind', async (t) => {
  const home = isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { 'a.txt': 'a\n' } });
  writeFileSync(join(repo, 'a.txt'), 'changed\n');
  writeFiles(repo, { 'loose.txt': 'x\n' });
  const before = gitState(repo);
  // Every file in the git folder, by name and size, so a stray file shows.
  const gitFolder = () => readdirSync(join(repo, '.git'), { recursive: true, encoding: 'utf8' })
    .map((f) => `${f}:${statSync(join(repo, '.git', f)).size}`).sort();
  const filesBefore = gitFolder();
  const docker = fake(t);
  for (const untracked of [false, true]) {
    const result = await runWith(t, repo, docker, { untracked });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'changed\n');
    assert.equal(readFileSync(join(repo, 'loose.txt'), 'utf8'), 'x\n');
  }
  assert.deepEqual(gitState(repo), before);
  assert.deepEqual(gitFolder(), filesBefore, 'no file is added to or changed in size in the git folder');
  assert.deepEqual(readdirSync(join(home, 'runs')), [], 'no temporary index or object folder is left');
});

test('C25 a run never passes on a partial snapshot, and each failure gets its outcome', async (t) => {
  const rows = [
    { name: 'tar fails in the container', run: { tarFails: true }, outcome: 'error', exitCode: 125 },
    { name: 'the test itself exits 125', run: { exitCode: 125 }, outcome: 'fail', exitCode: 125 },
    { name: 'U7 docker run fails before the test', run: { runFails: true, marker: false }, outcome: 'error', exitCode: 125 },
    { name: 'no marker: the image breaks the contract', run: { marker: false, exitCode: 0 }, outcome: 'error', exitCode: 125, says: /image contract/ },
    { name: 'the memory limit', run: { exitCode: 137, oom: true }, outcome: 'memory', exitCode: 137 },
    { name: 'docker inspect fails', run: { exitCode: 0 }, inspectFails: true, outcome: 'error', exitCode: 125 },
    { name: 'git archive fails: the container closes its input early', run: { exitCode: 0, skipStdin: true }, big: true, outcome: 'error', exitCode: 125, says: /git archive of the snapshot failed/ },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      // A file far larger than a pipe buffer, so git archive is still writing when the input closes.
      const files: Record<string, string> = row.big ? { 'big.bin': 'x'.repeat(4 * 1024 * 1024) } : {};
      const repo = makeRepo(t, { athanor: baseConfig, files });
      const docker = fake(t, { run: row.run, inspectFails: row.inspectFails });
      const result = await runWith(t, repo, docker);
      assert.equal(result.outcome, row.outcome, JSON.stringify(result));
      assert.equal(result.exitCode, row.exitCode);
      if (row.says) assert.match(said(result), row.says);
    });
  }
});

test('C28 only the hashed set reaches the build', async (t) => {
  isolate(t);
  const athanor = { ...baseConfig, dockerfile: 'test/Dockerfile', context: 'test', inputs: ['package-lock.json'] };
  const repo = makeRepo(t, {
    athanor,
    files: {
      'test/Dockerfile': 'FROM alpine\nCOPY package-lock.json /\n',
      'test/.gitignore': 'ignored.txt\n',
      'test/kept.txt': 'kept\n',
      'package-lock.json': '{}\n',
      'outside.txt': 'outside\n',
    },
  });
  writeFiles(repo, { 'test/ignored.txt': 'ignored\n', 'test/untracked.txt': 'untracked\n' });
  const docker = fake(t);
  const first = await runWith(t, repo, docker);
  assert.equal(first.outcome, 'pass', JSON.stringify(first));
  assert.deepEqual(tarNames(lastBuildTar(docker)), ['.gitignore', 'Dockerfile', 'kept.txt', 'package-lock.json']);
  const buildArgs = callsOf(docker.calls(), 'build')[0].args;
  assert.deepEqual(buildArgs.slice(-3), ['-f', 'Dockerfile', '-']);

  // With --untracked the untracked file reaches the container, and the build still gets only the hashed set.
  for (const f of readdirSync(join(docker.dir, 'images'))) unlinkSync(join(docker.dir, 'images', f));
  const withUntracked = await runWith(t, repo, docker, { untracked: true });
  assert.equal(withUntracked.outcome, 'pass', JSON.stringify(withUntracked));
  assert.equal(tarFile(lastRunTar(docker), 'test/untracked.txt'), 'untracked\n');
  assert.equal(callsOf(docker.calls(), 'build').length, 2);
  assert.deepEqual(tarNames(lastBuildTar(docker)), ['.gitignore', 'Dockerfile', 'kept.txt', 'package-lock.json']);

  git(repo, ['config', 'tar.umask', '0077']);
  docker.setScenario({});
  for (const f of readdirSync(join(docker.dir, 'images'))) unlinkSync(join(docker.dir, 'images', f));
  const second = await runWith(t, repo, docker);
  assert.equal(second.image!.tag, first.image!.tag);
  const modes = lastBuildTar(docker).filter((e) => e.type === '0').map((e) => e.mode);
  assert.ok(modes.every((m) => /644$/.test(m)), `modes ${modes}`);

  await t.test('a Dockerfile outside the context exits 125 before any build', async (t) => {
    const outside = makeRepo(t, { athanor: { ...baseConfig, dockerfile: 'Dockerfile', context: 'test' }, files: { Dockerfile: 'FROM alpine\n', 'test/x.txt': 'x\n' } });
    const d = fake(t);
    const result = await runWith(t, outside, d);
    assert.equal(result.exitCode, 125);
    assert.match(said(result), /outside the context folder/);
    assert.equal(callsOf(d.calls(), 'build').length, 0);
  });

  await t.test('an input whose place is taken by a file under context exits 125', async (t) => {
    const clash = makeRepo(t, {
      athanor: { ...baseConfig, context: 'test', inputs: ['package-lock.json'] },
      files: { 'test/package-lock.json': 'a\n', 'package-lock.json': 'b\n' },
    });
    const d = fake(t);
    const result = await runWith(t, clash, d);
    assert.equal(result.exitCode, 125);
    assert.match(said(result), /already is/);
  });

  await t.test('an inputs file git does not track, ignored or untracked, exits 125 before any build', async (t) => {
    for (const [name, files, extra] of [
      ['ignored', { '.gitignore': 'secret.env\n' }, { 'secret.env': 'KEY=1\n' }],
      ['untracked', {}, { 'secret.env': 'KEY=1\n' }],
    ] as [string, Record<string, string>, Record<string, string>][]) {
      // With --untracked too, an inputs file git doesn't track is refused before any build.
      for (const untracked of [false, true]) {
        const repo = makeRepo(t, { athanor: { ...baseConfig, context: 'test', inputs: ['secret.env'] }, files });
        writeFiles(repo, extra);
        const d = fake(t);
        const result = await runWith(t, repo, d, { untracked });
        assert.equal(result.exitCode, 125, `${name}, untracked ${untracked}: ${JSON.stringify(result)}`);
        assert.match(said(result), /inputs file "secret\.env" is not tracked by git.*Add it to git, or remove it from inputs/);
        assert.equal(callsOf(d.calls(), 'build').length, 0);
      }
    }
  });

  await t.test('an inputs name is a literal path, never a pattern, and a folder is refused', async (t) => {
    const glob = makeRepo(t, { athanor: { ...baseConfig, context: 'test', inputs: ['secret[1].env'] }, files: { 'secret1.env': 'tracked\n' } });
    writeFiles(glob, { 'secret[1].env': 'untracked\n' });
    const d = fake(t);
    const r = await runWith(t, glob, d);
    assert.equal(r.exitCode, 125, JSON.stringify(r));
    assert.match(said(r), /inputs file "secret\[1\]\.env" is not tracked by git/);
    assert.equal(callsOf(d.calls(), 'build').length, 0);

    const folder = makeRepo(t, { athanor: { ...baseConfig, context: 'test', inputs: ['cfg'] }, files: { 'cfg/a.json': '{}\n' } });
    const f = await runWith(t, folder, fake(t));
    assert.equal(f.exitCode, 125, JSON.stringify(f));
    assert.match(said(f), /inputs entry "cfg" is a folder/);
  });

  await t.test('a tracked input whose name git would quote is accepted', async (t) => {
    const named = makeRepo(t, { athanor: { ...baseConfig, context: 'test', inputs: ['café.json'] }, files: { 'café.json': '{}\n' } });
    const d = fake(t);
    const r = await runWith(t, named, d);
    assert.equal(r.outcome, 'pass', JSON.stringify(r));
    assert.equal(tarFile(lastBuildTar(d), 'café.json'), '{}\n');
  });

  await t.test('an input keeps the executable bit git records for it', async (t) => {
    const exec = makeRepo(t, { athanor: { ...baseConfig, context: 'test', inputs: ['tool.sh'] }, files: { 'tool.sh': 'echo hi\n' } });
    git(exec, ['update-index', '--chmod=+x', 'tool.sh']);
    git(exec, ['commit', '-q', '-m', 'exec']);
    const d = fake(t);
    const result = await runWith(t, exec, d);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.match(lastBuildTar(d).find((e) => e.name === 'tool.sh')!.mode, /755$/);
  });

  // MC8 (spec on ATH-7): macOS disks ignore case too, by default.
  await t.test('MC8 on Windows and macOS, a context spelled in another case is the same folder', { skip: process.platform !== 'win32' && process.platform !== 'darwin' && 'only Windows and macOS disks ignore case' }, async (t) => {
    const upper = makeRepo(t, { athanor: { ...baseConfig, context: 'TEST' } });
    const d = fake(t);
    const result = await runWith(t, upper, d);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
  });

  await t.test('a file marked export-ignore in the context still reaches the build', async (t) => {
    const marked = makeRepo(t, {
      athanor: { ...baseConfig, context: 'test' },
      files: { 'test/.gitattributes': 'x.txt export-ignore\n', 'test/x.txt': 'x\n', 'test/Dockerfile': 'FROM alpine\nCOPY x.txt /\n' },
    });
    const d = fake(t);
    const result = await runWith(t, marked, d);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.equal(tarFile(lastBuildTar(d), 'x.txt'), 'x\n');
  });
});

test('S4 athanor refuses a plain tcp endpoint unless the machine allows it', async (t) => {
  // The owner chose q8 A2: plain tcp without TLS is refused by default, with a
  // machine-config opt-out. An engine or builder off this machine also needs
  // allowRemoteDocker (ADR 0021); those cases are in remote.test.ts (L1 to L13),
  // with a loopback engine passing (L1), a plain tcp DOCKER_HOST refused (L7)
  // and a stopped engine (L13).
  const tls = { 'docker': ['ca.pem', 'cert.pem', 'key.pem'] };
  const passes: { name: string; env?: Record<string, string>; scenario?: Record<string, unknown>; machine?: Record<string, unknown> }[] = [
    { name: 'a plain tcp DOCKER_HOST with the machine opt-outs', env: { DOCKER_HOST: 'tcp://10.0.0.5:2375' }, machine: { allowPlainTcp: true, allowRemoteDocker: true } },
  ];
  for (const row of passes) {
    await t.test(`passes: ${row.name}`, async (t) => {
      const home = isolate(t, row.env ?? {});
      if (row.machine) writeFileSync(join(home, 'config.json'), JSON.stringify(row.machine));
      const repo = makeRepo(t, { athanor: baseConfig });
      const docker = fake(t, row.scenario ?? {});
      const result = await runWith(t, repo, docker);
      assert.equal(result.outcome, 'pass', JSON.stringify(result));
      assert.equal(callsOf(docker.calls(), 'run').length, 1);
    });
  }

  const refusals: { name: string; env?: Record<string, string>; scenario?: Record<string, unknown>; machine?: Record<string, unknown>; athanor?: unknown; says: RegExp }[] = [
    { name: 'a context with a plain tcp endpoint', env: { DOCKER_CONTEXT: 'remote' }, scenario: { contextHost: 'tcp://10.0.0.5:2375' }, says: /DOCKER_CONTEXT \("remote"\).*without TLS.*allowPlainTcp/s },
    { name: 'a context whose TLS verification is skipped', scenario: { contextHost: 'tcp://10.0.0.5:2376', contextTls: tls, contextSkipTls: true }, says: /active Docker context.*without TLS/s },
    { name: 'the opt-out set in the repo config', env: { DOCKER_HOST: 'tcp://10.0.0.5:2375' }, athanor: { ...baseConfig, allowPlainTcp: true }, says: /unknown key "allowPlainTcp"/ },
    { name: 'the opt-out as a string in the machine file', env: { DOCKER_HOST: 'tcp://10.0.0.5:2375' }, machine: { allowPlainTcp: 'yes' }, says: /allowPlainTcp must be true or false/ },
  ];
  for (const row of refusals) {
    await t.test(`refuses: ${row.name}`, async (t) => {
      const home = isolate(t, row.env ?? {});
      if (row.machine) writeFileSync(join(home, 'config.json'), JSON.stringify(row.machine));
      const repo = makeRepo(t, { athanor: row.athanor ?? baseConfig });
      const docker = fake(t, row.scenario ?? {});
      const result = await runWith(t, repo, docker);
      assert.equal(result.exitCode, 125, JSON.stringify(result));
      assert.match(said(result), row.says);
      assert.equal(callsOf(docker.calls(), 'build').length + callsOf(docker.calls(), 'run').length, 0);
    });
  }
});

test('C32 with core.autocrlf=true, a file stored with LF arrives with LF in the snapshot and the build', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig, files: { 'test/lf.sh': 'one\ntwo\n', 'run.sh': 'a\nb\n' } });
  git(repo, ['config', 'core.autocrlf', 'true']);
  for (const f of ['test/lf.sh', 'run.sh']) unlinkSync(join(repo, f));
  git(repo, ['checkout', '--', '.']);
  const docker = fake(t);
  const result = await runWith(t, repo, docker);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  assert.equal(tarFile(lastRunTar(docker), 'run.sh'), 'a\nb\n');
  assert.equal(tarFile(lastBuildTar(docker), 'lf.sh'), 'one\ntwo\n');
  assert.ok(existsSync(join(repo, 'run.sh')));
});

test('V1 a memory run keeps the container\'s own exit in containerExitCode, and no other run has it', async (t) => {
  const rows = [
    { name: 'a process was killed, then the test exited 0', run: { exitCode: 0, oom: true }, container: 0 },
    { name: 'a process was killed, then the test exited 3', run: { exitCode: 3, oom: true }, container: 3 },
    { name: 'the test itself was killed', run: { exitCode: 137, oom: true }, container: 137 },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: baseConfig });
      const result = await runWith(t, repo, fake(t, { run: row.run }));
      assert.equal(result.outcome, 'memory', JSON.stringify(result));
      assert.equal(result.exitCode, 137);
      assert.equal(result.containerExitCode, row.container);
    });
  }
  const others = [
    { name: 'pass', run: { exitCode: 0 }, outcome: 'pass' },
    { name: 'fail', run: { exitCode: 1 }, outcome: 'fail' },
  ];
  for (const row of others) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: baseConfig });
      const result = await runWith(t, repo, fake(t, { run: row.run }));
      assert.equal(result.outcome, row.outcome, JSON.stringify(result));
      assert.equal('containerExitCode' in result, false);
    });
  }
});
