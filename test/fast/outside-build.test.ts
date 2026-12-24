// An outside configuration's build (docs/spec/04-claims-configuration.md):
// the object path form, the combinations of dockerfile and context, and the
// files read from the configuration folder. The configuration folder is a
// temporary folder outside the tested repo. One top-level test per acceptance
// claim, with its cases as rows. outside.test.ts holds the other claims.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync, symlinkSync, appendFileSync, chmodSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { run, serve } from '#dist/index.js';
import { said, makeRepo, isolate, fake, uniquePrefix, baseConfig, tempDir, writeFiles, callsOf, tarFile, tarNames, git } from '../helpers.ts';
import type { Call, TarEntry } from '../helpers.ts';
import { bounded } from '../wait.ts';

const bareRepo = (t: TestContext, files: Record<string, string> = {}) => makeRepo(t, { files });
const buildTar = (calls: Call[]): TarEntry[] => callsOf(calls, 'build').at(-1)!.tar!;
const buildFile = (calls: Call[]): string => {
  const args = callsOf(calls, 'build').at(-1)!.args;
  return args[args.indexOf('-f') + 1] as string;
};
const inConfig = (path: string) => ({ config: path });
const commands = { test: ['true'] };
// A configuration folder with a Dockerfile and a file in `image/`, and a loose input.
const SIDE = { 'image/Dockerfile': 'FROM alpine:outside\n', 'image/lib/tool.sh': 'echo hi\r\n', 'extra/deps.lock': 'locked\n' };

function sideConfig(t: TestContext, config: Record<string, unknown>, files: Record<string, string> = SIDE): { folder: string; file: string } {
  const folder = tempDir(t, 'athanor-config-');
  writeFiles(folder, files);
  const file = join(folder, 'config.json');
  writeFileSync(file, JSON.stringify({ commands, ...config }));
  return { folder, file };
}

async function runWith(t: TestContext, repo: string, file: string, onSideFile?: (file: string) => void) {
  const docker = fake(t);
  const result = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), config: { file, from: 'flag' }, onSideFile });
  return { result, calls: docker.calls() };
}

// A run that must end before any build.
async function refused(t: TestContext, repo: string, file: string, says: RegExp) {
  const { result, calls } = await runWith(t, repo, file);
  assert.equal(result.exitCode, 125, JSON.stringify(result));
  assert.match(said(result), says);
  assert.equal(callsOf(calls, 'build').length + callsOf(calls, 'run').length, 0, 'no build or run');
}

test('OC6 a string path is in the tested repo, the object form is in the configuration folder, and the repo configuration refuses the object form', async (t) => {
  isolate(t);
  const repo = bareRepo(t, { 'a.lock': 'from the repo\n' });
  const { file } = sideConfig(t, { dockerfile: 'test/Dockerfile', inputs: ['a.lock', inConfig('extra/deps.lock')] }, { ...SIDE, 'test/Dockerfile': 'FROM wrong\n', 'a.lock': 'wrong\n' });
  const { result, calls } = await runWith(t, repo, file);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  assert.equal(tarFile(buildTar(calls), 'Dockerfile'), 'FROM alpine:3.20\n');
  assert.equal(tarFile(buildTar(calls), 'a.lock'), 'from the repo\n');
  assert.equal(tarFile(buildTar(calls), 'extra/deps.lock'), 'locked\n');

  const message = (key: string, place: string) => `"${key}" in ${place} must be a repo-relative path; { "config": ... } works only in an outside configuration.`;
  const rows = [
    { key: 'dockerfile', set: { dockerfile: inConfig('Dockerfile') } },
    { key: 'context', set: { context: inConfig('.') } },
    { key: 'inputs', set: { inputs: [inConfig('a')] } },
  ];
  for (const row of rows) {
    for (const json of [true, false]) {
      await t.test(`${row.key} in ${json ? 'athanor.json' : 'package.json'}`, async (t) => {
        const athanor = { ...baseConfig, ...row.set };
        const own = json
          ? makeRepo(t, { packageJson: false, files: { 'athanor.json': JSON.stringify(athanor) } })
          : makeRepo(t, { athanor });
        const docker = fake(t);
        const r = await run({ cwd: own, docker: docker.docker, prefix: uniquePrefix() });
        assert.equal(r.exitCode, 125);
        assert.equal(r.message, message(row.key, json ? 'athanor.json' : 'the "athanor" key in package.json'));
        assert.equal(docker.calls().length, 0);
      });
    }
  }
  const shapes = [{}, { config: '' }, { config: 3 }, { config: 'a', other: 1 }, { repo: 'a' }];
  for (const shape of shapes) {
    await t.test(`an outside configuration with context ${JSON.stringify(shape)}`, async (t) => {
      const bad = sideConfig(t, { dockerfile: 'test/Dockerfile', context: shape });
      await refused(t, repo, bad.file, /context must be a repo-relative path string, or \{ "config"/);
    });
  }
});

test('OC7 a path that leaves the configuration folder, and a link inside a configuration-side context, exit 125', async (t) => {
  const rows: { name: string; config: (elsewhere: string) => Record<string, unknown>; link?: string; says: RegExp }[] = [
    { name: 'dockerfile through ..', config: () => ({ dockerfile: inConfig('../Dockerfile') }), says: /dockerfile.*outside the configuration folder/ },
    { name: 'an absolute dockerfile', config: (e) => ({ dockerfile: inConfig(join(e, 'Dockerfile')) }), says: /dockerfile.*relative to the configuration folder/ },
    { name: 'context through ..', config: () => ({ dockerfile: inConfig('image/Dockerfile'), context: inConfig('..') }), says: /context.*outside the configuration folder/ },
    { name: 'input through ..', config: () => ({ dockerfile: 'test/Dockerfile', inputs: [inConfig('../x')] }), says: /inputs.*outside the configuration folder/ },
    { name: 'a linked context', config: () => ({ dockerfile: inConfig('link/Dockerfile') }), link: 'link', says: /outside the configuration folder.*link/ },
    { name: 'a link inside the context', config: () => ({ dockerfile: inConfig('image/Dockerfile') }), link: 'image/lib/link', says: /image\/lib\/link.*not a regular file or folder/ },
    { name: 'a missing dockerfile', config: () => ({ dockerfile: inConfig('image/Nope') }), says: /dockerfile "image\/Nope" does not exist in the configuration folder/ },
    { name: 'a folder as the dockerfile', config: () => ({ dockerfile: inConfig('image') }), says: /dockerfile "image".*not a regular file/ },
    { name: 'a folder as an input', config: () => ({ dockerfile: 'test/Dockerfile', inputs: [inConfig('extra')] }), says: /inputs "extra".*not a regular file/ },
    { name: 'a file as the context', config: () => ({ dockerfile: inConfig('image/Dockerfile'), context: inConfig('extra/deps.lock') }), says: /context "extra\/deps\.lock".*not a folder/ },
    { name: 'a dockerfile outside its context', config: () => ({ dockerfile: inConfig('image/Dockerfile'), context: inConfig('extra') }), says: /Dockerfile.*outside the context folder/ },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = bareRepo(t);
      const elsewhere = tempDir(t, 'athanor-elsewhere-');
      writeFiles(elsewhere, { Dockerfile: 'FROM elsewhere\n' });
      const { folder, file } = sideConfig(t, row.config(elsewhere));
      // A junction needs no rights on Windows; elsewhere it is a plain symlink.
      if (row.link) symlinkSync(elsewhere, join(folder, row.link), 'junction');
      await refused(t, repo, file, row.says);
    });
  }
  await t.test('a pipe inside the context', { skip: process.platform === 'win32' ? 'no mkfifo on Windows' : false }, async (t) => {
    isolate(t);
    const repo = bareRepo(t);
    const { folder, file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile') });
    assert.equal(bounded('mkfifo', [join(folder, 'image', 'pipe')], { shell: false }).status, 0);
    await refused(t, repo, file, /image\/pipe.*not a regular file or folder/);
  });
});

test('OC8 each combination of dockerfile and context gives its result, and a taken path exits 125', async (t) => {
  await t.test('an object dockerfile with no context: the context is its folder, configuration side', async (t) => {
    isolate(t);
    const { file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile') });
    const { result, calls } = await runWith(t, bareRepo(t), file);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(tarNames(buildTar(calls)), ['Dockerfile', 'lib/tool.sh']);
    assert.equal(buildFile(calls), 'Dockerfile');
    assert.equal(tarFile(buildTar(calls), 'Dockerfile'), 'FROM alpine:outside\n');
  });
  await t.test('both objects: the dockerfile is inside the context', async (t) => {
    isolate(t);
    const { file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile'), context: inConfig('.'), inputs: ['test/Dockerfile'] });
    const { result, calls } = await runWith(t, bareRepo(t), file);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(tarNames(buildTar(calls)), ['config.json', 'extra/deps.lock', 'image/Dockerfile', 'image/lib/tool.sh', 'test/Dockerfile']);
    assert.equal(buildFile(calls), 'image/Dockerfile');
  });
  await t.test('an object dockerfile with a string context: the repo\'s tree plus .athanor-dockerfile', async (t) => {
    isolate(t);
    const { file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile'), context: 'app' });
    const { result, calls } = await runWith(t, bareRepo(t, { 'app/main.js': 'main\n' }), file);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(tarNames(buildTar(calls)), ['.athanor-dockerfile', 'main.js']);
    assert.equal(buildFile(calls), '.athanor-dockerfile');
    assert.equal(tarFile(buildTar(calls), '.athanor-dockerfile'), 'FROM alpine:outside\n');
  });
  await t.test('a string dockerfile and context, with a configuration-side input', async (t) => {
    isolate(t);
    const { file } = sideConfig(t, { dockerfile: 'test/Dockerfile', context: 'test', inputs: [inConfig('extra/deps.lock')] });
    const { result, calls } = await runWith(t, bareRepo(t), file);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(tarNames(buildTar(calls)), ['Dockerfile', 'extra/deps.lock']);
  });
  const rows: { name: string; config: Record<string, unknown>; repo?: Record<string, string>; side?: Record<string, string>; says: RegExp }[] = [
    { name: 'a string dockerfile with an object context', config: { dockerfile: 'test/Dockerfile', context: inConfig('.') }, says: /can't be inside a context in the configuration folder/ },
    { name: 'a repo file at .athanor-dockerfile', config: { dockerfile: inConfig('image/Dockerfile'), context: '.' }, repo: { '.athanor-dockerfile': 'x\n' }, says: /"\.athanor-dockerfile".*already/ },
    { name: 'a repo folder at .athanor-dockerfile', config: { dockerfile: inConfig('image/Dockerfile'), context: '.' }, repo: { '.athanor-dockerfile/x': 'x\n' }, says: /"\.athanor-dockerfile".*already/ },
    { name: 'a repo input at .athanor-dockerfile', config: { dockerfile: inConfig('image/Dockerfile'), context: 'test', inputs: ['.athanor-dockerfile'] }, repo: { '.athanor-dockerfile': 'x\n' }, says: /"\.athanor-dockerfile".*already/ },
    { name: 'a configuration input at .athanor-dockerfile', config: { dockerfile: inConfig('image/Dockerfile'), context: 'test', inputs: [inConfig('.athanor-dockerfile')] }, side: { ...SIDE, '.athanor-dockerfile': 'x\n' }, says: /"\.athanor-dockerfile".*already/ },
    { name: 'a configuration input on a repo context file', config: { dockerfile: 'test/Dockerfile', context: '.', inputs: [inConfig('extra/deps.lock')] }, repo: { 'extra/deps.lock': 'x\n' }, says: /"extra\/deps\.lock".*already/ },
    { name: 'a repo input on a configuration context file', config: { dockerfile: inConfig('image/Dockerfile'), inputs: ['lib/tool.sh'] }, repo: { 'lib/tool.sh': 'x\n' }, says: /"lib\/tool\.sh".*already/ },
    { name: 'both inputs at one path', config: { dockerfile: 'test/Dockerfile', inputs: ['extra/deps.lock', inConfig('extra/deps.lock')] }, repo: { 'extra/deps.lock': 'x\n' }, says: /"extra\/deps\.lock".*already/ },
    { name: 'a configuration input under a repo file', config: { dockerfile: 'test/Dockerfile', context: '.', inputs: [inConfig('extra/deps.lock')] }, repo: { extra: 'x\n' }, says: /"extra\/deps\.lock".*already/ },
    { name: 'a configuration input where the context has a folder', config: { dockerfile: 'test/Dockerfile', context: '.', inputs: [inConfig('flat')] }, repo: { 'flat/x': 'x\n' }, side: { flat: 'y\n' }, says: /"flat".*already/ },
    { name: 'a repo input under a configuration context file', config: { dockerfile: inConfig('image/Dockerfile'), inputs: ['lib/tool.sh/x'] }, repo: { 'lib/tool.sh/x': 'x\n' }, says: /"lib\/tool\.sh\/x".*already/ },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = bareRepo(t, row.repo);
      const { file } = sideConfig(t, row.config, row.side);
      await refused(t, repo, file, row.says);
    });
  }
});

test('OC9 the tag follows configuration-side content, no repo filter runs on those files, and each has mode 100644', async (t) => {
  isolate(t);
  const mark = join(tempDir(t, 'athanor-marker-'), 'ran');
  const repo = bareRepo(t);
  // A clean filter on the paths the configuration-side files take in the tree.
  // No file of the repo's own matches, so git's own reads of the repo run it on none.
  writeFiles(repo, { '.git/info/attributes': '/Dockerfile filter=up\n*.sh filter=up\n*.lock filter=up\n' });
  appendFileSync(join(repo, '.git', 'config'), `[filter "up"]\n\tclean = "echo ran >> '${mark.replace(/\\/g, '/')}'; tr a-z A-Z"\n`);
  const { folder, file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile'), inputs: [inConfig('extra/deps.lock')] });
  chmodSync(join(folder, 'image', 'lib', 'tool.sh'), 0o755);
  const tag = async () => {
    const { result, calls } = await runWith(t, repo, file);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    return { tag: result.image!.tag, calls };
  };
  const first = await tag();
  const entries = buildTar(first.calls).filter((e) => e.type === '0');
  assert.equal(tarFile(entries, 'lib/tool.sh'), 'echo hi\r\n', 'the bytes as read');
  assert.equal(tarFile(entries, 'extra/deps.lock'), 'locked\n');
  // git archive writes a 100644 blob as 0644 under athanor's pinned tar.umask.
  assert.deepEqual(entries.map((e) => parseInt(e.mode, 8).toString(8)), ['644', '644', '644']);
  assert.equal(existsSync(mark), false, 'the filter never ran');
  assert.equal((await tag()).tag, first.tag, 'the same content');
  writeFileSync(join(folder, 'image', 'lib', 'tool.sh'), 'echo bye\n');
  assert.notEqual((await tag()).tag, first.tag, 'changed content');
});

test('OC15 a configuration-side context never puts a .git entry in the tree', async (t) => {
  isolate(t);
  const repo = bareRepo(t);
  const { folder, file } = sideConfig(t, { dockerfile: inConfig('Dockerfile') }, {
    Dockerfile: 'FROM alpine\n', '.git/config': 'secret\n', 'sub/.GIT/HEAD': 'secret\n', 'nested/.git': 'gitdir: x\n', 'sub/kept': 'k\n', '.gitignore': 'g\n',
  });
  // A link inside .git ends the run if athanor reads that folder at all.
  symlinkSync(tempDir(t, 'athanor-elsewhere-'), join(folder, '.git', 'link'), 'junction');
  const { result, calls } = await runWith(t, repo, file);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  assert.deepEqual(tarNames(buildTar(calls)), ['.gitignore', 'Dockerfile', 'config.json', 'sub/kept']);

  const rows = [
    { dockerfile: inConfig('.git/Dockerfile') },
    { dockerfile: inConfig('Dockerfile'), context: inConfig('.git') },
    { dockerfile: 'test/Dockerfile', inputs: [inConfig('.git/config')] },
  ];
  for (const [i, row] of rows.entries()) {
    await t.test(`a configured path inside .git, row ${i + 1}`, async (t) => {
      const bad = sideConfig(t, row, { Dockerfile: 'FROM alpine\n', '.git/Dockerfile': 'FROM x\n', '.git/config': 'secret\n' });
      await refused(t, repo, bad.file, /goes through a \.git entry/);
    });
  }
  await t.test('a configuration folder that lies inside .git', async (t) => {
    const outer = tempDir(t, 'athanor-config-');
    writeFiles(outer, { '.git/own/Dockerfile': 'FROM x\n', '.git/own/config.json': JSON.stringify({ commands, dockerfile: inConfig('Dockerfile') }) });
    await refused(t, repo, join(outer, '.git', 'own', 'config.json'), /goes through a \.git entry/);
  });
  await t.test('a configured path that a link leads into .git', async (t) => {
    const bad = sideConfig(t, { dockerfile: inConfig('alias/Dockerfile') }, { '.git/Dockerfile': 'FROM x\n' });
    symlinkSync(join(bad.folder, '.git'), join(bad.folder, 'alias'), 'junction');
    await refused(t, repo, bad.file, /goes through a \.git entry/);
  });
});

// The image tag of a folder's files as athanor stored them before ATH-13: each
// through hash-object with no filters, then into an index at mode 100644.
function tagOfFiles(t: TestContext, folder: string, objectFormat: string): string {
  const paths = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(folder.length + 1)).map((p) => (process.platform === 'win32' ? p.replaceAll('\\', '/') : p));
  const store = tempDir(t, 'athanor-store-');
  git(store, ['init', '-q', `--object-format=${objectFormat}`]);
  const blobs = git(store, ['hash-object', '-w', '--no-filters', '--', ...paths.map((p) => join(folder, p))]).trim().split('\n');
  assert.equal(blobs.length, paths.length);
  const added = bounded('git', ['update-index', '-z', '--index-info'], { cwd: store, input: paths.map((p, i) => `100644 ${blobs[i]}\t${p}\0`).join(''), shell: false });
  assert.equal(added.status, 0, String(added.stderr));
  const tree = git(store, ['write-tree']).trim();
  return `athanor:${createHash('sha256').update(`athanor-image-v3\n${tree}\nDockerfile`).digest('hex').slice(0, 32)}`;
}

test('CF1 a configuration-side context gives the tree git makes of the same files one by one', async (t) => {
  // Both sides of the 100 objects below which fast-import unpacks its pack.
  for (const [objectFormat, extra] of [['sha1', 3], ['sha1', 120], ['sha256', 120]] as const) {
    await t.test(`${objectFormat}, ${extra} more files`, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { objectFormat });
      const { folder, file } = sideConfig(t, { dockerfile: inConfig('Dockerfile') }, {
        Dockerfile: 'FROM alpine\n', '.gitattributes': '*.txt text eol=crlf\n*.id ident\n', 'a.id': '$Id$\n',
        empty: '', 'crlf.txt': 'a\r\nb\r\n', 'no-newline': 'x', 'same-1': 'same\n', 'same-2': 'same\n',
        'like a stream': 'blob\nmark :1\ndata 3\ndone\n', 'deep/er/\u00e9t\u00e9 #1.txt': 'accents\n', "it's": 'quote\n', 'run.sh': 'echo hi\n',
        ...(process.platform === 'win32' ? {} : { 'a"b': 'double\n', 'back\\slash': 'back\n', '"quoted"': 'quoted\n', 'new\nline': 'line\n' }),
        ...Object.fromEntries(Array.from({ length: extra }, (_, i) => [`many/${i}.txt`, `file ${i}\n`])),
      });
      writeFileSync(join(folder, 'binary'), Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7) % 256)));
      chmodSync(join(folder, 'run.sh'), 0o755);
      const { result, calls } = await runWith(t, repo, file);
      assert.equal(result.outcome, 'pass', JSON.stringify(result));
      assert.equal(result.image!.tag, tagOfFiles(t, folder, objectFormat));
      const sent = buildTar(calls).find((e) => e.name === 'binary')!;
      assert.ok(Buffer.from(sent.content!, 'base64').equals(readFileSync(join(folder, 'binary'))), 'the bytes reach the build');
    });
  }
});

// What `work` gives, and the trace of each git process it started.
async function traced<T>(t: TestContext, work: () => Promise<T>): Promise<{ value: T; traces: string[] }> {
  const folder = tempDir(t, 'athanor-traces-');
  const saved = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = folder;
  try {
    const value = await work();
    return { value, traces: readdirSync(folder).map((name) => readFileSync(join(folder, name), 'utf8')) };
  } finally {
    if (saved === undefined) delete process.env.GIT_TRACE2_EVENT; else process.env.GIT_TRACE2_EVENT = saved;
  }
}

test('CF2 a larger configuration-side context starts no more git processes', async (t) => {
  const started = async (count: number): Promise<number> => {
    const { file } = sideConfig(t, { dockerfile: inConfig('Dockerfile') }, {
      Dockerfile: 'FROM alpine\n', ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}`, `${i}\n`])),
    });
    const repo = bareRepo(t);
    const { value: { result }, traces } = await traced(t, () => runWith(t, repo, file));
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    return traces.length;
  };
  isolate(t);
  // Both above the 100 objects below which git starts one more process to unpack.
  const few = await started(120);
  assert.ok(few > 0, 'git wrote its traces');
  assert.equal(await started(360), few);
});

test('CF3 an interrupt while configuration-side files are read ends git, reads no further file, builds nothing and leaves no scratch folder', async (t) => {
  const files = { Dockerfile: 'FROM alpine\n', ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, `${i}\n`])) };
  for (const verb of ['run', 'serve'] as const) {
    await t.test(verb, async (t) => {
      const home = isolate(t);
      const { file } = sideConfig(t, { dockerfile: inConfig('Dockerfile'), servers: { dev: { argv: ['true'], port: 3000 } } }, files);
      const docker = fake(t);
      const stop = new AbortController();
      const read: string[] = [];
      const options = {
        cwd: bareRepo(t), docker: docker.docker, prefix: uniquePrefix(), config: { file, from: 'flag' as const }, signal: stop.signal,
        onSideFile: (f: string) => { read.push(f); if (read.length === 3) stop.abort(); },
      };
      const { value: result, traces } = await traced(t, async () => (verb === 'run' ? run(options) : serve({ ...options, name: 'dev' })));
      assert.equal(result.outcome, verb === 'run' ? 'interrupted' : 'stopped', JSON.stringify(result));
      assert.equal(result.exitCode, 130);
      assert.equal(read.length, 3, 'no file is read after the interrupt');
      // A git left to end by itself records its exit; one that is ended does not.
      const stores = traces.filter((trace) => trace.includes('"fast-import"'));
      assert.ok(!stores.some((trace) => trace.includes('"event":"exit"')), 'git was ended');
      assert.equal(callsOf(docker.calls(), 'build').length + callsOf(docker.calls(), 'run').length, 0, 'no build or run');
      assert.deepEqual(readdirSync(join(home, 'runs')), [], 'no scratch folder is left');
    });
  }
});

test('CF4 a configuration-side file that vanishes before it is read exits 125, named by its path in the configuration folder', async (t) => {
  isolate(t);
  const { folder, file } = sideConfig(t, { dockerfile: inConfig('image/Dockerfile') });
  const { result, calls } = await runWith(t, bareRepo(t), file, (f) => { if (f === 'image/lib/tool.sh') rmSync(join(folder, f)); });
  assert.equal(result.exitCode, 125, JSON.stringify(result));
  assert.match(said(result), /"image\/lib\/tool\.sh" in the configuration folder could not be read \(ENOENT\)/);
  assert.equal(said(result).includes(folder), false, 'no absolute path');
  assert.equal(callsOf(calls, 'build').length + callsOf(calls, 'run').length, 0, 'no build or run');
});
