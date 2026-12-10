// The CLI as a child process: version, package shape, and command lines that
// end before Docker. One top-level test per acceptance claim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resultLine } from '#dist/cli.js';
import { dirname } from 'node:path';
import { cli, tempDir } from '../helpers.ts';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('C20 --version prints the package version', async () => {
  const r = await cli(['--version']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

// ATH-25 C3: every exit-125 path prints the message line, then a NEXT: line with
// the way out, on stderr; with --json the error result carries the same next.
test('ATH-25 C3 a refusal prints its message, then a NEXT: line, and --json carries next', async (t) => {
  await t.test('a line the parser refuses', async () => {
    const r = await cli(['run', '--bogus']);
    assert.equal(r.code, 125);
    assert.equal(r.stderr, 'athanor: unknown flag "--bogus" for athanor run.\nNEXT: Use one of its flags: --json, --untracked, --output, --base, --config, --max-wait.\n');
    const json = await cli(['run', '--bogus', '--json']);
    assert.equal(json.code, 125);
    assert.deepEqual(JSON.parse(json.stdout), {
      schema: 1, outcome: 'error', exitCode: 125,
      message: 'unknown flag "--bogus" for athanor run.',
      next: 'Use one of its flags: --json, --untracked, --output, --base, --config, --max-wait.',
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
