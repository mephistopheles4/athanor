// One runner, named tiers: node test/run.mjs <fast|docker> [file filter] [--host-fallback=<reason>]
// fast   — a fake Docker and real git in temporary repos.
// docker — real Docker with the Alpine fixture in test/fixture.
// Each run clears dist/ and builds it first (scripts/build.mjs), so run one at
// a time per worktree. A failed build ends the run as a failure.
// --host-fallback=<reason> (fast only) names why this fast run is on the host
// and not in athanor (ADR 0024); the runner prints it and runs as usual.
// The last line is "result: <tier> pass" or "result: <tier> fail".
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tiers = { fast: join(here, 'fast'), docker: join(here, 'docker') };
const FLAG = '--host-fallback';
// The reason can reach a posted record, so it is plain words only, and a bad
// one is refused without being echoed.
const PLAIN_REASON = /^[A-Za-z0-9 .,:;'()-]{1,80}$/;

// A refusal: what failed, then what to do instead on a NEXT: line.
function fail(message, next) {
  console.error(message);
  console.error(`NEXT: ${next}`);
  process.exit(2);
}

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith(FLAG));
const [tier, filter] = args.filter((a) => !a.startsWith(FLAG));
// An unquoted reason reaches the runner as more words after the flag; one of
// them would otherwise become the file filter.
const stray = args.slice(args.findIndex((a) => a.startsWith(FLAG)) + 1).filter((a) => !a.startsWith(FLAG));
if (!tiers[tier]) fail(`usage: node test/run.mjs <${Object.keys(tiers).join('|')}> [filter] [${FLAG}=<reason>]`, 'Name a tier, such as node test/run.mjs fast.');
if (flags.length > 0) {
  const [flag] = flags;
  if (!flag.startsWith(`${FLAG}=`)) fail(`${FLAG} takes its reason after =.`, `Write it as ${FLAG}='<reason>'.`);
  const reason = flag.slice(FLAG.length + 1).trim();
  if (reason === '') fail(`${FLAG} needs a reason.`, 'Say in plain words why this run is on the host.');
  if (!PLAIN_REASON.test(reason) || reason.split(' ').some((w) => w.length > 24)) {
    fail(`${FLAG} takes a short reason in plain words: at most 80 letters, digits, spaces and basic punctuation, no word over 24.`, 'Leave out paths, tokens and pasted errors.');
  }
  if (stray.length > 0) fail(`the ${FLAG} reason reached the runner as more than one argument, so it needs quotes.`, `Quote it, as ${FLAG}='<reason>'.`);
  if (tier !== 'fast') fail(`${FLAG} is for the fast tier only; the docker tier runs on the host anyway.`, `Leave ${FLAG} off the docker tier.`);
  console.log(`host fallback: ${reason}`);
}
const built = spawnSync(process.execPath, [join(here, '..', 'scripts', 'build.mjs')], { stdio: 'inherit', shell: false });
if (built.status !== 0) {
  // build.mjs names its own next step; when it could not start, say one here.
  if (built.error || built.status === null) console.error('NEXT: Check that node runs, then run again.');
  console.log(`result: ${tier} fail`);
  process.exit(1);
}
const files = readdirSync(tiers[tier])
  .filter((f) => f.endsWith('.test.ts') && (!filter || f.includes(filter)))
  .sort()
  .map((f) => join(tiers[tier], f));
if (files.length === 0) {
  console.error(`no ${tier} test file matches "${filter}"`);
  console.error(`NEXT: Give part of a file name in test/${tier}, or leave the filter out.`);
  console.log(`result: ${tier} fail`);
  process.exit(2);
}
// A configuration the machine names must not reach a test.
delete process.env.ATHANOR_CONFIG;
// Test files run side by side, one per CPU: each file is its own process, and
// every test has its own state folder and lock name prefix, so none share a
// lock, a port or a folder. Tests within a file still run one at a time.
const concurrency = availableParallelism();
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', `--test-concurrency=${concurrency}`, ...files], { stdio: 'inherit', shell: false });
child.on('exit', (code) => {
  console.log(`result: ${tier} ${code === 0 ? 'pass' : 'fail'}`);
  process.exit(code ?? 1);
});
