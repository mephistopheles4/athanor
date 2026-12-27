// The CLI as a child process: version, package shape, and command lines that
// end before Docker. One top-level test per acceptance claim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseArgs, resultLine } from '#dist/cli.js';
import { dirname } from 'node:path';
import { baseConfig, cli, makeRepo, tempDir } from '../helpers.ts';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('C20 --version prints the package version', async () => {
  const r = await cli(['--version']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

test('RN3 --help lists every command, and a command\'s --help lists each of its flags; both exit 0', async () => {
  // Written out, not read from the CLI's own table: an entry lost there must fail here.
  const commands = Object.entries({
    run: ['--json', '--untracked', '--ignored', '--output', '--base', '--config', '--max-wait', '--docker-option'],
    status: ['--json'],
    prune: ['--json', '--dry-run', '--days'],
    serve: ['--json', '--port', '--config', '--docker-option'],
  });
  const all = await cli(['--help']);
  assert.equal(all.code, 0, all.stderr);
  assert.equal(all.stderr, '');
  const listed = all.stdout.split('\n').flatMap((l) => /^ {2}([a-z]+) {2,}\S/.exec(l)?.[1] ?? []);
  assert.deepEqual(listed, commands.map(([name]) => name));
  for (const [name, flags] of commands) {
    const one = await cli([name, '--help']);
    assert.equal(one.code, 0, one.stderr);
    assert.equal(one.stderr, '');
    assert.ok(one.stdout.includes(`athanor ${name}`), one.stdout);
    const shown = one.stdout.split('\n').flatMap((l) => /^ {2}(--[a-z-]+)(?: <[a-z]+>)? {2,}\S/.exec(l)?.[1] ?? []);
    assert.deepEqual(shown, [...flags, '--help']);
  }
});

test('RN3 --help after -- belongs to the test command', () => {
  assert.deepEqual(parseArgs(['run', '--', 'npm', '--help']).options.command, ['npm', '--help']);
  assert.deepEqual(parseArgs(['run', 'test', '--', '--help']).options.args, ['--help']);
});

test('RN4 --ignored takes one path each time it is given, and the run gets it', async (t) => {
  assert.deepEqual(parseArgs(['run', '--ignored', 'a.local', '--ignored', 'build', 'fast']).options.ignored, ['a.local', 'build']);
  assert.throws(() => parseArgs(['run', '--ignored']), /--ignored needs/);
  assert.throws(() => parseArgs(['run', '--ignored', '--json']), /--ignored needs/);
  const repo = makeRepo(t, { athanor: baseConfig });
  const missing = await cli(['run', '--ignored', 'none.local'], { cwd: repo, env: { ATHANOR_HOME: tempDir(t, 'athanor-home-') } });
  assert.equal(missing.code, 125);
  assert.match(missing.stderr, /none\.local.*doesn't exist.*\nNEXT: \S/);
});

test('E13 athanor serve takes --docker-option too, and the server gets it', async (t) => {
  const cwd = makeRepo(t, { athanor: { ...baseConfig, servers: { dev: { argv: ['x'], port: 3000 } } } });
  const refused = await cli(['serve', '--docker-option', '--tty', 'dev'], { cwd, env: { ATHANOR_HOME: tempDir(t, 'athanor-home-') } });
  assert.equal(refused.code, 125);
  assert.match(refused.stderr, /--tty in the command line would break the server/);
  for (const after of [[], ['dev']]) {
    const slip = await cli(['serve', '--docker-option', '--env', 'TOKEN=hush', ...after], { cwd, env: { ATHANOR_HOME: tempDir(t, 'athanor-home-') } });
    assert.equal(slip.code, 125);
    assert.match(slip.stderr, /TOKEN=\.\.\./);
    assert.doesNotMatch(slip.stderr, /hush/);
  }
});

test('RN6 --docker-option takes one Docker option each time it is given, and the run gets it', async (t) => {
  assert.deepEqual(parseArgs(['run', '--docker-option', '--network=none', '--docker-option', '--privileged', 'fast']).options, { json: false, dockerOptions: ['--network=none', '--privileged'], name: 'fast' });
  assert.throws(() => parseArgs(['run', '--docker-option']), /--docker-option needs/);
  assert.throws(() => parseArgs(['run', '--docker-option=--env=TOKEN=hush']), (e: Error) => /unknown flag "--docker-option"/.test(e.message) && !e.message.includes('hush'));
  const refused = await cli(['run', '--docker-option', '--tty'], { cwd: makeRepo(t, { athanor: baseConfig }), env: { ATHANOR_HOME: tempDir(t, 'athanor-home-') } });
  assert.equal(refused.code, 125);
  assert.match(refused.stderr, /--tty in the command line would break the run/);
  for (const after of [[], ['test']]) {
    const slip = await cli(['run', '--docker-option', '--env', 'TOKEN=hush', ...after], { cwd: makeRepo(t, { athanor: baseConfig }), env: { ATHANOR_HOME: tempDir(t, 'athanor-home-') } });
    assert.equal(slip.code, 125);
    assert.match(slip.stderr, /TOKEN=\.\.\./);
    assert.doesNotMatch(slip.stderr, /hush/);
  }
});

// NX1: every exit-125 path prints the message line, then a NEXT: line with
// the way out, on stderr; with --json the error result carries the same next.
test('NX1 a refusal prints its message, then a NEXT: line, and --json carries next', async (t) => {
  await t.test('a line the parser refuses', async () => {
    const r = await cli(['run', '--bogus']);
    assert.equal(r.code, 125);
    assert.equal(r.stderr, 'athanor: unknown flag "--bogus" for athanor run.\nNEXT: Use one of its flags: --json, --untracked, --ignored, --output, --base, --config, --max-wait, --docker-option.\n');
    const json = await cli(['run', '--bogus', '--json']);
    assert.equal(json.code, 125);
    assert.deepEqual(JSON.parse(json.stdout), {
      schema: 1, outcome: 'error', exitCode: 125,
      message: 'unknown flag "--bogus" for athanor run.',
      next: 'Use one of its flags: --json, --untracked, --ignored, --output, --base, --config, --max-wait, --docker-option.',
    });
    assert.equal(json.stderr, r.stderr);
  });
  await t.test('a run the core refuses', async (t) => {
    const outside = tempDir(t, 'athanor-nogit-');
    const env = { ATHANOR_HOME: tempDir(t, 'athanor-home-'), GIT_CEILING_DIRECTORIES: dirname(outside) };
    const r = await cli(['run'], { cwd: outside, env });
    assert.equal(r.code, 125);
    const lines = r.stderr.trimEnd().split('\n');
    assert.match(lines.at(-2)!, /^athanor: athanor could not run the test \(exit 125\): This folder is not inside a git repository\.$/);
    assert.match(lines.at(-1)!, /^NEXT: \S/);
    const json = await cli(['run', '--json'], { cwd: outside, env });
    assert.equal(json.code, 125);
    const result = JSON.parse(json.stdout);
    assert.equal(result.outcome, 'error');
    assert.equal(typeof result.next, 'string');
    assert.equal(lines.at(-1), `NEXT: ${result.next}`);
  });
});

test('V2 the result line says when the test exited on its own after the memory limit killed a process', () => {
  const line = (containerExitCode: number) => resultLine({ schema: 1, outcome: 'memory', exitCode: 137, containerExitCode });
  assert.match(line(0), /^the test exited 0, but the memory limit killed a process/);
  assert.match(line(3), /^the test exited 3, but the memory limit killed a process/);
  assert.match(line(137), /^the memory limit ended the run/);
});
