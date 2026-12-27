// Configuration, paths, ceilings and environment values: each bad case exits
// 125 with a plain message, before any Docker call. One top-level test per
// acceptance claim, with its cases as rows.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, symlinkSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { run, serve, status } from '#dist/index.js';
import type { RunOptions, RunResult } from '#dist/index.js';
import { resolveRunLimit, resolveServerLimit } from '#dist/run-config.js';
import { AthanorError } from '#dist/errors.js';
import type { Call } from '../helpers.ts';
import { said, makeRepo, isolate, fake, uniquePrefix, baseConfig, tempDir, callsOf, steadyLabels, cli, together, waited } from '../helpers.ts';

async function runIn(t: TestContext, repo: string, extra: RunOptions = {}) {
  const docker = fake(t);
  const result = await run({ cwd: repo, docker: docker.docker, prefix: uniquePrefix(), ...extra });
  return { result, calls: docker.calls() };
}

function assertSetupError(result: RunResult, calls: Call[], pattern: RegExp) {
  assert.equal(result.outcome, 'error', JSON.stringify(result));
  assert.equal(result.exitCode, 125);
  assert.match(said(result), pattern);
  assert.equal(callsOf(calls, 'build').length + callsOf(calls, 'run').length, 0, 'no build or run');
}

test('C18 bad configuration and bad command lines exit 125 naming the problem; -- overrides the named command', async (t) => {
  const configRows = [
    { name: 'missing key', athanor: undefined, says: /no repo configuration.*add an athanor\.json.*"athanor" key in package\.json/is },
    { name: 'unknown command name', athanor: baseConfig, runName: 'lint', says: /no command named "lint".*Its commands are: test/s },
    { name: 'a name that is a built-in object member', athanor: baseConfig, runName: 'constructor', says: /no command named "constructor".*Its commands are: test/s },
    { name: 'string command', athanor: { ...baseConfig, commands: { test: 'npm test' } }, says: /commands\.test must be an array of strings, such as \["npm", "test"\]/ },
    { name: 'array with a number', athanor: { ...baseConfig, commands: { test: ['node', 3] } }, says: /commands\.test must be an array of strings, such as \["npm", "test"\]/ },
    { name: 'empty array', athanor: { ...baseConfig, commands: { test: [] } }, says: /commands\.test must be an array of strings, such as \["npm", "test"\]/ },
    { name: 'no dockerfile', athanor: { commands: baseConfig.commands }, says: /"dockerfile" is required.*the repo-relative path of the Dockerfile/ },
    { name: 'unknown key', athanor: { ...baseConfig, image: 'x' }, says: /unknown key "image". Its keys are: dockerfile/ },
    { name: 'bad memory', athanor: { ...baseConfig, memory: '2gb' }, says: /memory must be digits followed by m or g, such as 512m or 2g/ },
    { name: 'bad cpus', athanor: { ...baseConfig, cpus: 0 }, says: /cpus must be a number greater than 0/ },
    { name: 'bad timeout', athanor: { ...baseConfig, timeoutMinutes: '5' }, says: /timeoutMinutes must be a number greater than 0/ },
    { name: 'dockerOptions not a list', athanor: { ...baseConfig, dockerOptions: '--privileged' }, says: /dockerOptions must be a list of strings/ },
    { name: 'inputs not a list', athanor: { ...baseConfig, inputs: 'a' }, says: /inputs must be a list of repo-relative paths, such as \["package-lock\.json"\]/ },
    { name: 'no commits yet', athanor: baseConfig, commit: false, says: /no commits yet.*Make a first commit, then run again/s },
  ];
  for (const row of configRows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: row.athanor, commit: row.commit ?? true });
      const { result, calls } = await runIn(t, repo, { name: row.runName });
      assertSetupError(result, calls, row.says);
    });
  }

  const lineRows = [
    { args: [], says: /athanor: No subcommand given.\nNEXT: Give one of the subcommands: run, status, prune/ },
    { args: ['frobnicate'], says: /unknown subcommand "frobnicate".*run, status, prune.*athanor --help/s },
    { args: ['run', '--bogus'], says: /unknown flag "--bogus" for athanor run.\nNEXT: Use one of its flags: --json, --untracked, --ignored, --output/ },
    { args: ['status', '--untracked'], says: /unknown flag "--untracked" for athanor status.\nNEXT: Use one of its flags: --json./ },
    { args: ['prune', '--days', '0'], says: /--days must be a positive whole number of days.\nNEXT: Give a number right after --days, such as --days 30/ },
    { args: ['prune', '--days', 'x'], says: /--days must be a positive whole number of days.\nNEXT: Give a number right after --days, such as --days 30/ },
    { args: ['prune', '--days', '1.5'], says: /--days must be a positive whole number of days.\nNEXT: Give a number right after --days, such as --days 30/ },
    { args: ['prune', '--days'], says: /--days must be a positive whole number of days.\nNEXT: Give a number right after --days, such as --days 30/ },
    { args: ['run', 'a', 'b'], says: /one command name.*put it after --/s },
    { args: ['run', '--'], says: /nothing after --.\nNEXT: Give the command to run after it/ },
  ];
  for (const row of lineRows) {
    await t.test(`athanor ${row.args.join(' ')}`, async () => {
      const r = await cli(row.args);
      assert.equal(r.code, 125, r.stderr);
      assert.match(r.stderr, row.says);
    });
  }

  await t.test('a command after -- overrides the named one', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const { result, calls } = await runIn(t, repo, { command: ['echo', 'hi'] });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(callsOf(calls, 'run')[0].args.slice(-2), ['echo', 'hi']);
  });
});

test('C17 a path outside the repo root exits 125 before any Docker call', async (t) => {
  const outside = tempDir(t, 'athanor-outside-');
  writeFileSync(join(outside, 'Dockerfile'), 'FROM alpine\n');
  const rows = [
    { name: 'dockerfile through ..', athanor: { ...baseConfig, dockerfile: '../Dockerfile' }, says: /dockerfile.*outside the repo/ },
    { name: 'absolute dockerfile', athanor: { ...baseConfig, dockerfile: join(outside, 'Dockerfile') }, says: /dockerfile.*outside the repo/ },
    { name: 'context through ..', athanor: { ...baseConfig, context: '..' }, says: /context.*outside the repo/ },
    { name: 'input through ..', athanor: { ...baseConfig, inputs: ['../x.lock'] }, says: /inputs.*outside the repo/ },
    { name: 'linked context', athanor: { ...baseConfig, context: 'link' }, link: true, says: /context.*outside the repo/ },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: row.athanor });
      if (row.link) symlinkSync(outside, join(repo, 'link'), 'junction');
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, row.says);
      assert.equal(calls.length, 0, 'no Docker call at all');
    });
  }

  await t.test('a sibling folder whose name starts with the repo name is outside', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { athanor: baseConfig });
    const sibling = repo + 'x';
    mkdirSync(sibling);
    t.after(() => rmSync(sibling, { recursive: true, force: true }));
    writeFileSync(join(sibling, 'Dockerfile'), 'FROM alpine\n');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ athanor: { ...baseConfig, dockerfile: join(sibling, 'Dockerfile') } }));
    const { result, calls } = await runIn(t, repo);
    assertSetupError(result, calls, /dockerfile.*outside the repo/);
    assert.equal(calls.length, 0);
  });
});

test('C31 U3 a repo value above a machine ceiling exits 125 naming the key and the ceiling', async (t) => {
  const rows = [
    { set: { memory: '9g' }, says: /memory 9g is above the machine ceiling maxMemory 8g/ },
    { set: { cpus: 5 }, file: { maxCpus: 4 }, says: /cpus 5 is above the machine ceiling maxCpus 4/ },
    { set: { timeoutMinutes: 121 }, says: /timeoutMinutes 121 is above the machine ceiling maxTimeoutMinutes 120/ },
    { set: { memory: '3g' }, file: { maxMemory: '2048m' }, says: /memory 3g is above the machine ceiling maxMemory 2048m/ },
  ];
  for (const row of rows) {
    await t.test(JSON.stringify(row.set), async (t) => {
      const home = isolate(t);
      if (row.file) writeFileSync(join(home, 'config.json'), JSON.stringify(row.file));
      const repo = makeRepo(t, { athanor: { ...baseConfig, ...row.set } });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, row.says);
    });
  }

  await t.test('a value equal to its ceiling runs', async (t) => {
    const home = isolate(t);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxMemory: '10g', maxCpus: 4, maxTimeoutMinutes: 45 }));
    const repo = makeRepo(t, { athanor: { ...baseConfig, memory: '10g', cpus: 4, timeoutMinutes: 45 } });
    const { result, calls } = await runIn(t, repo);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    const a = callsOf(calls, 'run')[0].args;
    assert.equal(a[a.indexOf('--memory') + 1], '10g');
    assert.equal(a[a.indexOf('--cpus') + 1], '4');
    assert.ok(a.includes('ATHANOR_GRACE_LIMIT=2760'), '45 minutes plus 60 seconds');
  });
});

test('U4 U5 maxCpus caps a run with no cpus; with no maxCpus a repo cpus has no ceiling', async (t) => {
  const rows = [
    { name: 'U4 maxCpus 3 and no cpus gives --cpus 3', file: { maxCpus: 3 }, set: {}, cpus: '3' },
    { name: 'U5 no maxCpus and cpus 5 gives --cpus 5', file: {}, set: { cpus: 5 }, cpus: '5' },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      const home = isolate(t);
      writeFileSync(join(home, 'config.json'), JSON.stringify(row.file));
      const repo = makeRepo(t, { athanor: { ...baseConfig, ...row.set } });
      const { result, calls } = await runIn(t, repo);
      assert.equal(result.outcome, 'pass', JSON.stringify(result));
      const a = callsOf(calls, 'run')[0].args;
      assert.equal(a[a.indexOf('--cpus') + 1], row.cpus);
    });
  }
});

test('C24 the machine file sets limits under the repo, is read from ATHANOR_HOME, and a bad one exits 125', async (t) => {
  const badRows = [
    { content: '{ not json', says: /config\.json is not valid JSON/ },
    { content: JSON.stringify({ maxruns: 3 }), says: /config\.json.*unknown key "maxruns"/ },
    { content: JSON.stringify({ maxRuns: '3' }), says: /config\.json.*maxRuns must be a positive whole number/ },
    { content: JSON.stringify({ pruneDays: 1.5 }), says: /config\.json.*pruneDays must be a positive whole number/ },
    { content: JSON.stringify({ maxCpus: -1 }), says: /config\.json.*maxCpus must be a number greater than 0/ },
    { content: JSON.stringify({ dockerOptions: [1] }), says: /config\.json.*dockerOptions must be a list of strings/ },
    { content: JSON.stringify([1]), says: /config\.json must hold one JSON object/ },
    { content: '{"constructor": 1}', says: /config\.json.*unknown key "constructor"/ },
    { content: '{"__proto__": {}}', says: /config\.json.*unknown key "__proto__"/ },
  ];
  for (const row of badRows) {
    await t.test(row.content, async (t) => {
      const home = isolate(t);
      writeFileSync(join(home, 'config.json'), row.content);
      const repo = makeRepo(t, { athanor: baseConfig });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, row.says);
    });
  }

  await t.test('U2 a repo without limits takes the file; a repo with its own keeps them', async (t) => {
    const home = isolate(t);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ memory: '3g', cpus: 3, timeoutMinutes: 45 }));
    const plain = makeRepo(t, { athanor: baseConfig });
    const a = callsOf((await runIn(t, plain)).calls, 'run')[0].args;
    assert.equal(a[a.indexOf('--memory') + 1], '3g');
    assert.equal(a[a.indexOf('--cpus') + 1], '3');
    assert.ok(a.includes('ATHANOR_GRACE_LIMIT=2760'), '45 minutes plus 60 seconds');

    const own = makeRepo(t, { athanor: { ...baseConfig, memory: '1g', cpus: 1.5 } });
    const b = callsOf((await runIn(t, own)).calls, 'run')[0].args;
    assert.equal(b[b.indexOf('--memory') + 1], '1g');
    assert.equal(b[b.indexOf('--cpus') + 1], '1.5');
  });

  await t.test('a missing state folder is created where ATHANOR_HOME points', async (t) => {
    const home = isolate(t);
    process.env.ATHANOR_HOME = join(home, 'nested', 'state');
    const repo = makeRepo(t, { athanor: baseConfig });
    const { result } = await runIn(t, repo);
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.ok(existsSync(process.env.ATHANOR_HOME));
  });
  await t.test('maxRuns 3 in the file: three at once', async (t) => {
    const home = isolate(t);
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxRuns: 3 }));
    const { results, progress } = await together(t, 3);
    assert.deepEqual(results.map((r) => r.slot).sort(), [1, 2, 3]);
    assert.equal(progress.some(waited), false);
  });
  await t.test('ATHANOR_MAX_RUNS=1 overrides maxRuns 3: the second takes one slot', async (t) => {
    const home = isolate(t, { ATHANOR_MAX_RUNS: '1' });
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxRuns: 3 }));
    const { results } = await together(t, 2);
    assert.deepEqual(results.map((r) => r.slot), [1, 1]);
  });
});

// MC5 (spec on ATH-7): athanor holds at most 64 of each lock on macOS.
test('MC5 on macOS a limit above 64 exits 125 naming where it was set; Linux and Windows accept it', async (t) => {
  const file = join(tempDir(t), 'config.json');
  const machine = (values: { maxRuns?: number; maxServers?: number }) => ({ file, values });
  const refused = (resolve: () => unknown, says: string) => assert.throws(resolve, (error: unknown) => error instanceof AthanorError && said(error) === says);
  const fromEnv = 'ATHANOR_MAX_RUNS is 65, but athanor can hold at most 64 runs on macOS. Set it to 64 or less.';
  const fromFile = (key: string) => `${key} 65 in ${file} is above 64, the most athanor can hold on macOS. Set it to 64 or less.`;

  await t.test('macOS refuses 65 and takes 64', () => {
    refused(() => resolveRunLimit({ ATHANOR_MAX_RUNS: '65' }, machine({}), 'darwin'), fromEnv);
    refused(() => resolveRunLimit({}, machine({ maxRuns: 65 }), 'darwin'), fromFile('maxRuns'));
    refused(() => resolveServerLimit(machine({ maxServers: 65 }), 'darwin'), fromFile('maxServers'));
    assert.equal(resolveRunLimit({ ATHANOR_MAX_RUNS: '64' }, machine({}), 'darwin').limit, 64);
    assert.equal(resolveRunLimit({}, machine({ maxRuns: 64 }), 'darwin').limit, 64);
    assert.equal(resolveServerLimit(machine({ maxServers: 64 }), 'darwin').limit, 64);
  });

  await t.test('Linux and Windows take 65', () => {
    for (const platform of ['linux', 'win32'] as const) {
      assert.equal(resolveRunLimit({ ATHANOR_MAX_RUNS: '65' }, machine({}), platform).limit, 65);
      assert.equal(resolveRunLimit({}, machine({ maxRuns: 65 }), platform).limit, 65);
      assert.equal(resolveServerLimit(machine({ maxServers: 65 }), platform).limit, 65);
    }
  });

  await t.test('on a Mac, run, serve and status refuse it', { skip: process.platform !== 'darwin' && 'the cap is macOS only' }, async (t) => {
    const home = isolate(t, { ATHANOR_MAX_RUNS: '65' });
    const repo = makeRepo(t, { athanor: { ...baseConfig, servers: { dev: { argv: ['node'], port: 4321 } } } });
    const ran = await runIn(t, repo);
    assertSetupError(ran.result, ran.calls, /ATHANOR_MAX_RUNS is 65/);
    const shown = await cli(['status'], { cwd: repo });
    assert.equal(shown.code, 125, shown.stderr);
    assert.match(shown.stderr, /ATHANOR_MAX_RUNS is 65/);

    delete process.env.ATHANOR_MAX_RUNS;
    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxRuns: 65 }));
    assert.match(said((await runIn(t, repo)).result), /maxRuns 65 in /);
    await assert.rejects(status({ docker: fake(t).docker, prefix: uniquePrefix() }), /maxRuns 65 in /);

    writeFileSync(join(home, 'config.json'), JSON.stringify({ maxServers: 65 }));
    const served = await serve({ cwd: repo, name: 'dev', docker: fake(t).docker, prefix: uniquePrefix() });
    assert.equal(served.exitCode, 125, JSON.stringify(served));
    assert.match(said(served), /maxServers 65 in /);
    await assert.rejects(status({ docker: fake(t).docker, prefix: uniquePrefix() }), /maxServers 65 in /);
    // run never reads maxServers.
    assert.equal((await runIn(t, repo)).result.outcome, 'pass');
  });
});

test('T8 a configuration message names the file the bad value came from', async (t) => {
  const ceiling = (value: string, max: string, where: string) => `memory ${value} is above the machine ceiling maxMemory ${max}. Lower it in ${where},`;
  const rows = [
    { name: 'a repo value', athanor: { ...baseConfig, memory: '9g' }, says: () => ceiling('9g', '8g', 'the "athanor" key in package.json') },
    { name: 'a machine file value', file: { memory: '9g' }, says: (home: string) => ceiling('9g', '8g', `the machine configuration file ${join(home, 'config.json')}`) },
    { name: 'the default value', file: { maxMemory: '1g' }, says: () => ceiling('2g', '1g', 'the "athanor" key in package.json') },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      const home = isolate(t);
      if (row.file) writeFileSync(join(home, 'config.json'), JSON.stringify(row.file));
      const repo = makeRepo(t, { athanor: row.athanor ?? baseConfig });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, /above the machine ceiling/);
      assert.ok(said(result).includes(row.says(home)), result.message);
    });
  }
});

test('T9 J7 a key only the machine may set is refused in the repo configuration, and a repo key in the machine file', async (t) => {
  const repoKeys = 'dockerfile, context, inputs, commands, servers, memory, cpus, timeoutMinutes, processes, dockerOptions';
  const machineKeys = 'memory, cpus, timeoutMinutes, processes, maxRuns, maxServers, pruneDays, maxMemory, maxCpus, maxTimeoutMinutes, maxProcesses, allowPlainTcp, allowRemoteDocker, maxOutputMegabytes, dockerOptions';
  const machineOnly = { maxRuns: 3, pruneDays: 7, maxMemory: '4g', maxCpus: 2, maxTimeoutMinutes: 60, allowPlainTcp: true };
  for (const [key, value] of Object.entries(machineOnly)) {
    await t.test(`${key} in the repo`, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: { ...baseConfig, [key]: value } });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, /unknown key/);
      assert.equal(result.message, `The "athanor" key in package.json has an unknown key "${key}". Its keys are: ${repoKeys}.`);
    });
  }
  await t.test('maxRuns in athanor.json', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { packageJson: false, files: { 'athanor.json': asJson({ ...baseConfig, maxRuns: 3 }) } });
    const { result, calls } = await runIn(t, repo);
    assertSetupError(result, calls, /unknown key/);
    assert.equal(result.message, `athanor.json has an unknown key "maxRuns". Its keys are: ${repoKeys}.`);
  });
  const repoOnly = { dockerfile: 'Dockerfile', context: '.', inputs: [], commands: { test: ['true'] } };
  for (const [key, value] of Object.entries(repoOnly)) {
    await t.test(`${key} in the machine file`, async (t) => {
      const home = isolate(t);
      writeFileSync(join(home, 'config.json'), JSON.stringify({ [key]: value }));
      const repo = makeRepo(t, { athanor: baseConfig });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, /unknown key/);
      assert.equal(result.message, `The machine configuration file ${join(home, 'config.json')} has an unknown key "${key}". Its keys are: ${machineKeys}.`);
    });
  }
});

// The athanor.json tests (issue 7): a repo whose configuration is in
// athanor.json, in both places, or in neither.
const MARKER = 'SECRET-MARKER-7f3a';
const bothFiles = /athanor\.json.*package\.json|package\.json.*athanor\.json/s;
const asJson = (o: unknown) => JSON.stringify(o, null, 2) + '\n';
function assertNoLeak(message: string, repo: string, ...texts: string[]) {
  assert.ok(!message.includes(repo), 'the message holds the repo path');
  for (const x of texts) assert.ok(!message.includes(x), `the message holds ${x}`);
}

test('J1 a run configured in athanor.json makes the same Docker calls as the same object under the key', async (t) => {
  isolate(t);
  const config = { ...baseConfig, memory: '1g', cpus: 1.5, timeoutMinutes: 10, inputs: ['a.lock'] };
  const files = { 'a.lock': 'x\n' };
  const byFile = makeRepo(t, { packageJson: false, files: { ...files, 'athanor.json': asJson(config) } });
  const byKey = makeRepo(t, { athanor: config, files });
  const prefix = uniquePrefix();
  const shape = async (repo: string) => {
    const docker = fake(t);
    const result = await run({ cwd: repo, docker: docker.docker, prefix });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    // The image tag is part of the comparison: it hashes the context and the inputs.
    return docker.calls().filter((c) => c.args[0] === 'build' || c.args[0] === 'run').map((c) => steadyLabels(c.args));
  };
  const a = await shape(byFile);
  assert.equal(a.length, 2);
  assert.deepEqual(a, await shape(byKey));
});

test('J2 the key alone still works, and its messages name package.json', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { athanor: baseConfig });
  const { result } = await runIn(t, repo);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  const bad = makeRepo(t, { athanor: { ...baseConfig, image: 'x' } });
  const { result: r2, calls } = await runIn(t, bad);
  assertSetupError(r2, calls, /The "athanor" key in package\.json has an unknown key "image"/);
});

test('J3 athanor.json next to a package.json with no athanor key is read', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { files: { 'athanor.json': asJson({ ...baseConfig, commands: { test: ['echo', 'from-json'] } }) } });
  const { result, calls } = await runIn(t, repo);
  assert.equal(result.outcome, 'pass', JSON.stringify(result));
  assert.deepEqual(callsOf(calls, 'run')[0].args.slice(-2), ['echo', 'from-json']);
});

test('J4 athanor.json and an athanor key in package.json exit 125 naming both files', async (t) => {
  const rows = [
    { name: 'a valid key', athanor: baseConfig, json: asJson(baseConfig) },
    { name: 'a key set to null', athanor: null, json: asJson(baseConfig) },
    { name: 'a valid key and an athanor.json that is not valid JSON', athanor: baseConfig, json: '{ not json' },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { athanor: row.athanor, files: { 'athanor.json': row.json } });
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, bothFiles);
      assert.match(said(result), /keep one/i);
      assert.equal(calls.length, 0, 'no Docker call at all');
    });
  }
});

test('J5 athanor.json with a package.json that is not valid JSON exits 125 naming package.json', async (t) => {
  isolate(t);
  const repo = makeRepo(t, { files: { 'athanor.json': asJson(baseConfig), 'package.json': `{ ${MARKER}` } });
  const { result, calls } = await runIn(t, repo);
  assertSetupError(result, calls, /package\.json.*not valid JSON/s);
  assert.equal(said(result), 'package.json at the repo root is not valid JSON, so athanor cannot tell whether it also has an "athanor" key next to athanor.json. Fix it, then run again.');
  assertNoLeak(said(result), repo, MARKER);
  assert.equal(calls.length, 0, 'no Docker call at all');
});

test('J6 athanor.json gets the key checks, and one that cannot be read, or links outside the repo, exits 125', async (t) => {
  const rows: { name: string; json?: string; dir?: boolean; says: RegExp; exact?: string; absent?: string[] }[] = [
    { name: 'invalid JSON', json: `{ ${MARKER}`, says: /athanor\.json.*not valid JSON/s, exact: 'athanor.json at the repo root is not valid JSON. Fix it, then run again.', absent: [MARKER] },
    { name: 'not an object', json: '[1]', says: /athanor\.json must hold one JSON object/ },
    { name: 'an unknown key', json: asJson({ ...baseConfig, image: 'x' }), says: /athanor\.json has an unknown key "image". Its keys are: dockerfile/ },
    { name: 'a string command', json: asJson({ ...baseConfig, commands: { test: 'npm test' } }), says: /athanor\.json.*commands\.test must be an array of strings/s },
    { name: 'a bad type', json: asJson({ ...baseConfig, cpus: 0 }), says: /athanor\.json.*cpus must be a number greater than 0/s },
    { name: 'no dockerfile', json: asJson({ commands: baseConfig.commands }), says: /"dockerfile" is required in athanor\.json/ },
    { name: 'a folder named athanor.json', dir: true, says: /athanor\.json at the repo root could not be read/ },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, { files: row.json !== undefined ? { 'athanor.json': row.json } : {} });
      if (row.dir) mkdirSync(join(repo, 'athanor.json'));
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, row.says);
      if (row.exact !== undefined) assert.equal(said(result), row.exact);
      assertNoLeak(said(result), repo, ...(row.absent ?? []));
      assert.equal(calls.length, 0, 'no Docker call at all');
    });
  }

  await t.test('a path outside the repo set in athanor.json names athanor.json', async (t) => {
    isolate(t);
    const repo = makeRepo(t, { files: { 'athanor.json': asJson({ ...baseConfig, dockerfile: '../Dockerfile' }) } });
    const { result, calls } = await runIn(t, repo);
    assertSetupError(result, calls, /dockerfile "\.\.\/Dockerfile" in athanor\.json is outside the repo/);
  });

  await t.test('a link named athanor.json to a file outside the repo exits 125 and shows none of its keys', async (t) => {
    isolate(t);
    const outside = tempDir(t, 'athanor-outside-');
    writeFileSync(join(outside, 'other.json'), JSON.stringify({ outsideKeyName: 1 }));
    const repo = makeRepo(t);
    symlinkSync(join(outside, 'other.json'), join(repo, 'athanor.json'), 'file');
    const { result, calls } = await runIn(t, repo);
    assertSetupError(result, calls, /athanor\.json at the repo root could not be read/);
    assertNoLeak(said(result), repo, 'outsideKeyName');
    assert.equal(calls.length, 0, 'no Docker call at all');
  });
});

test('CF5 a configuration file that starts with a byte order mark is read as if it had none', async (t) => {
  const bom = '\uFEFF';
  const own = { ...baseConfig, commands: { test: ['echo', 'marked'] } };
  const ran = (calls: Call[]) => callsOf(calls, 'run')[0].args.slice(-2);
  const repoRows: { name: string; files: Record<string, string> }[] = [
    { name: 'athanor.json', files: { 'athanor.json': bom + asJson(own) } },
    { name: 'the package.json key', files: { 'package.json': bom + asJson({ athanor: own }) } },
  ];
  for (const row of repoRows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const { result, calls } = await runIn(t, makeRepo(t, { packageJson: false, files: row.files }));
      assert.equal(result.outcome, 'pass', JSON.stringify(result));
      assert.deepEqual(ran(calls), ['echo', 'marked']);
    });
  }

  await t.test('an outside configuration, over a package.json key that has one too', async (t) => {
    isolate(t);
    const file = join(tempDir(t, 'athanor-config-'), 'config.json');
    writeFileSync(file, bom + asJson(own));
    const repo = makeRepo(t, { packageJson: false, files: { 'package.json': bom + asJson({ athanor: baseConfig }) } });
    const { result, calls } = await runIn(t, repo, { config: { file, from: 'flag' } });
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    assert.deepEqual(ran(calls), ['echo', 'marked']);
    assert.equal(result.config?.replaced, 'package.json');
  });

  await t.test('the machine file', async (t) => {
    const home = isolate(t);
    writeFileSync(join(home, 'config.json'), bom + asJson({ memory: '3g' }));
    const { result, calls } = await runIn(t, makeRepo(t, { athanor: baseConfig }));
    assert.equal(result.outcome, 'pass', JSON.stringify(result));
    const a = callsOf(calls, 'run')[0].args;
    assert.equal(a[a.indexOf('--memory') + 1], '3g');
  });
});

test('J8 with no repo configuration the message names both forms', async (t) => {
  const rows = [
    { name: 'no package.json', opts: { packageJson: false } },
    { name: 'a package.json with no athanor key', opts: {} },
  ];
  for (const row of rows) {
    await t.test(row.name, async (t) => {
      isolate(t);
      const repo = makeRepo(t, row.opts);
      const { result, calls } = await runIn(t, repo);
      assertSetupError(result, calls, bothFiles);
      assert.match(said(result), /Add an athanor\.json at the repo root.*"athanor" key in package\.json/s);
    });
  }
});
