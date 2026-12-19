// Tests wait for the event, not for a time (ATH-36, AGENTS.md "Running the tests").
// A test that sleeps, reads a stopwatch or sets a short deadline passes or fails on
// how busy the runner is. This reads every test file, helper, fake and driver under
// test/, with the programs they write as text, and refuses each of the rules below.
// No comment lifts a rule. Only test/wait.ts, where the shared waits live, names a
// timer. test/run.mjs is the runner, not a test, and is not read.
//
// What a text scan cannot see, so a reviewer checks it by hand: a name put together
// at run time (as this file does, so as not to refuse itself), a timer in a file
// outside test/, a short time handed to the product as an option or to the fake as
// its pace, and a wait inside a shell command a test runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const WAITS = 'wait.ts';
const RUNNER = 'run.mjs';

function sources(): { name: string; text: string }[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|mjs|cjs|js)$/.test(e.name))
    .map((e) => relative(root, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .filter((name) => name !== WAITS && name !== RUNNER)
    .map((name) => ({ name, text: readFileSync(join(root, name), 'utf8') }));
}

// Names put together here, so this file does not match its own rules.
const word = (...parts: string[]): string => parts.join('');
const TIMER = new RegExp(`\\b(${word('set', 'Timeout')}|${word('set', 'Interval')})\\b|${word('node:ti', 'mers')}|['"]${word('tim', 'ers')}(/promises)?['"]|${word('AbortSignal', '.timeout')}|${word('Atomics', '.wait')}`);
const STOPWATCH = new RegExp(`${word('performance', '.now')}|\\b${word('hr', 'time')}\\b|${word('process', '.uptime')}`);
// Text matched as itself: every character a pattern gives a meaning is escaped.
const literal = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
// The clock read either way: Date.now() or new Date().getTime().
const NOW = `(?:${literal(word('Date', '.now()'))}|${literal(word('new Date()', '.getTime()'))})`;
const CLOCK_COMPARED = new RegExp(`${NOW}\\s*[<>]|[<>]=?\\s*${NOW}`);
const SHARED = new RegExp(`\\b(function|const|let|var)\\s+(${word('un', 'til')}|${word('co', 'mes')}|${word('pa', 'ce')})\\b`);
const PACE_IN_TEST = new RegExp(`import\\s*\\{[^}]*\\b${word('pa', 'ce')}\\b[^}]*\\}\\s*from\\s*'[^']*wait\\.ts'`);

// A synchronous child process started anywhere but through bounded in test/wait.ts,
// which ends it at a limit and fails the test if it ran that long.
const SYNC_CHILD = new RegExp(`\\b(${word('spawn', 'Sync')}|${word('execFile', 'Sync')}|${word('exec', 'Sync')})\\b`);

// What each file breaks, one line each.
function problems(name: string, text: string): string[] {
  const out: string[] = [];
  const lines = text.split('\n');
  const at = (re: RegExp, says: string): void => {
    lines.forEach((l, i) => { if (re.test(l)) out.push(`${name}:${i + 1} ${says}: ${l.trim()}`); });
  };
  at(TIMER, 'names a timer; wait for the event with until or comes from test/wait.ts');
  at(STOPWATCH, 'reads a stopwatch; check the order of events or count the work');
  at(CLOCK_COMPARED, 'compares the clock with a moment, a wait loop or deadline of its own; use until or comes');
  // A difference from a clock read kept in a name: an elapsed time.
  const kept = [...text.matchAll(new RegExp(`\\b(\\w+)\\s*=\\s*${NOW}`, 'g'))].map((m) => m[1]!);
  for (const k of kept) at(new RegExp(`${NOW}\\s*-\\s*${k}\\b`), `measures time elapsed since ${k}; check the order of events or count the work`);
  lines.forEach((l, i) => {
    // A literal of 60 s or more, or one of the shared limits; a name or a sum could hide a short one.
    for (const m of l.matchAll(/\btimeout:\s*(?!(?:CHILD_LIMIT_MS|WAIT_LIMIT_MS)\b)([\w.]+)/g)) {
      if (!/^[\d_]+$/.test(m[1]!) || Number(m[1]!.replaceAll('_', '')) < 60_000) out.push(`${name}:${i + 1} sets a timeout under 60 s; a hang limit is about ten times the slowest pass measured: ${l.trim()}`);
    }
  });
  at(SYNC_CHILD, 'starts a synchronous child process of its own; use bounded from test/wait.ts, which fails a child that runs past its limit');
  at(SHARED, 'copies a shared wait; import it from test/wait.ts');
  if (/\.test\.ts$/.test(name)) at(PACE_IN_TEST, 'uses the fakes\' pace in a test; wait for the event with until or comes');
  return out;
}

test('ATH-36 no test file, helper or fake races a clock', () => {
  const found = sources().flatMap((s) => problems(s.name, s.text));
  assert.deepEqual(found, [], `\n${found.join('\n')}\nNEXT: wait for the event with until or comes from test/wait.ts, as AGENTS.md "Running the tests" says.`);
});

test('ATH-36 the scan refuses each way of racing a clock, and passes a wait on the event', () => {
  const T = word('set', 'Timeout');
  const refused = [
    `await new Promise((r) => ${T}(r, 50));`,
    `import { ${T} as sleep } from '${word('node:ti', 'mers')}/promises';`,
    `const s = ${word('AbortSignal', '.timeout')}(1500);`,
    `const ms = ${word('performance', '.now')}();`,
    `while (${word('Date', '.now()')} < end) {}`,
    `const began = ${word('Date', '.now()')};\nassert.ok(${word('Date', '.now()')} - began < 3000);`,
    `test('x', { timeout: ${word('2', '0000')} }, () => {});`,
    `const r = ${word('spawn', 'Sync')}('git', ['status'], { shell: false });`,
    `const r = ${word('spawn', 'Sync')}('git', ['status'], { shell: false, timeout: 120_000 });`,
    `const out = ${word('execFile', 'Sync')}('git', ['status']);`,
    `async function ${word('un', 'til')}() {}`,
    `while (${word('new Date()', '.getTime()')} < end) {}`,
    `if (${word('process', '.uptime')}() > 5) {}`,
    `let began;\nbegan = ${word('Date', '.now()')};\nconst took = ${word('Date', '.now()')} - began;`,
    `const SHORT = 2000;\ntest('x', { ${word('time', 'out')}: SHORT }, () => {});`,
    `test('x', { ${word('time', 'out')}: 5e3 }, () => {});`,
    `const { ${T} } = require('${word('tim', 'ers')}');`,
  ];
  for (const text of refused) assert.notDeepEqual(problems('x.test.ts', text), [], text);
  assert.notDeepEqual(problems('x.test.ts', `import { ${word('pa', 'ce')} } from '../wait.ts';`), []);
  const passed = [
    `await until('the container', () => callsOf(docker.calls(), 'run').length > 0);`,
    `const r = bounded('git', ['status'], { encoding: 'utf8' });`,
    `const before = ${word('Date', '.now()')};\nassert.ok(lastAt >= before);`,
    `test('x', { timeout: 120_000 }, () => {});`,
    `const r = run('x', { timeout: WAIT_LIMIT_MS });`,
  ];
  for (const text of passed) assert.deepEqual(problems('x.test.ts', text), [], text);
});
