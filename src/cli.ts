// The thin CLI: parses arguments, prints, handles signals, returns the exit code.
// The core (index.ts) does the work and never prints or exits.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { run, status, prune, serve } from './index.js';
import type { RunResult, StatusResult, RunStatus, PruneResult, ServeResult, Serving, ConfigFile } from './index.js';
import type { DockerCommand } from './docker.js';
import { AthanorError, EXIT } from './errors.js';
import { showTyped } from './copy-out.js';
import { lockPort } from './slots.js';
import type { Kind } from './slots.js';
import { span } from './runs.js';

interface Flag {
  flag: string;
  // What the flag's value is, for a flag that takes one.
  value?: string;
  does: string;
}

interface CommandHelp {
  does: string;
  usage: string[];
  flags: Flag[];
}

const JSON_FLAG: Flag = { flag: '--json', does: 'Print the result as JSON on stdout.' };
const CONFIG_FLAG: Flag = { flag: '--config', value: 'file', does: 'Use this configuration in place of the repo\'s (or set ATHANOR_CONFIG).' };
const DOCKER_OPTION_FLAG: Flag = { flag: '--docker-option', value: 'option', does: 'Pass this docker run option, such as --gpus=all. Repeatable.' };

// The commands and their flags: what parseArgs accepts and what --help prints.
const COMMANDS = {
  run: {
    does: 'Run a test command in a fresh container, waiting for a free slot.',
    usage: ['athanor run [options] [<name>] [-- <args>...]', 'athanor run [options] -- <command>...'],
    flags: [
      JSON_FLAG,
      { flag: '--untracked', does: 'Include untracked files that git doesn\'t ignore.' },
      { flag: '--ignored', value: 'path', does: 'Include this file or folder even if git ignores it; the test code can read it and send it out. Repeatable.' },
      { flag: '--output', value: 'folder', does: 'Copy the command\'s outputs into this new folder.' },
      { flag: '--base', value: 'branch', does: 'Carry this branch\'s history, for a check that compares with it.' },
      CONFIG_FLAG,
      { flag: '--max-wait', value: 'minutes', does: 'Give up after this long without a slot (or set ATHANOR_MAX_WAIT).' },
      DOCKER_OPTION_FLAG,
    ],
  },
  status: {
    does: 'Show who holds the slots, who waits, and which containers exist.',
    usage: ['athanor status [options]'],
    flags: [JSON_FLAG],
  },
  prune: {
    does: 'Remove test images that have not been used for a while.',
    usage: ['athanor prune [options]'],
    flags: [
      JSON_FLAG,
      { flag: '--dry-run', does: 'List the images and remove none.' },
      { flag: '--days', value: 'number', does: 'Remove images unused for this many days (default: the machine\'s pruneDays, or 30).' },
    ],
  },
  serve: {
    does: 'Run a dev server from the configuration, on a port of 127.0.0.1.',
    usage: ['athanor serve [options] <name>'],
    flags: [
      { flag: '--json', does: 'Print one JSON line on stdout for each event.' },
      { flag: '--port', value: 'number', does: 'Publish on this port (default: a free one Docker picks).' },
      CONFIG_FLAG,
      DOCKER_OPTION_FLAG,
    ],
  },
} satisfies Record<string, CommandHelp>;

type Command = keyof typeof COMMANDS;

const isCommand = (word: string): word is Command => Object.hasOwn(COMMANDS, word);

interface CliOptions {
  json: boolean;
  // The command --help was asked about; none for athanor --help.
  about?: Command;
  name?: string;
  command?: string[];
  // Arguments for the named command, from after --.
  args?: string[];
  // Words after the name given without --, passed on so the core can say how to give them.
  extraNames?: string[];
  untracked?: boolean;
  // The --ignored paths, as given.
  ignored?: string[];
  // The --docker-option values, as given (ADR 0051).
  dockerOptions?: string[];
  output?: string;
  // The base to carry into the snapshot (ADR 0032).
  base?: string;
  // The --config flag's path, as given (ADR 0039).
  config?: string;
  dryRun?: boolean;
  days?: number;
  // The host port athanor serve publishes on (default: one Docker picks).
  port?: number;
  // The most minutes a run waits for a slot (docs/spec/04-claims-machine.md).
  maxWait?: number;
}

type Parsed = { command: 'version' | 'help' | Command; options: CliOptions };

interface ErrorResult {
  schema: 1;
  outcome: 'error';
  exitCode: number;
  message: string;
  // What to do instead, also printed on the NEXT: line.
  next: string;
}

const SUBCOMMANDS = `Give one of the subcommands: ${Object.keys(COMMANDS).join(', ')}. Run athanor --help to see what each does.`;

function version(): string {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

// Rows of two columns, the first padded to its widest.
function columns(rows: [string, string][]): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}

// The text of athanor --help, or of one command's --help.
function helpText(about?: Command): string {
  const lines: string[] = [];
  if (about === undefined) {
    lines.push('Usage: athanor <command> [options]', '', 'Commands:');
    lines.push(...columns(Object.entries(COMMANDS).map(([name, c]) => [name, c.does])));
    lines.push('', 'Run athanor <command> --help for its options, or athanor --version for the version.');
  } else {
    const { does, usage, flags }: CommandHelp = COMMANDS[about];
    lines.push(...usage.map((u, i) => `${i === 0 ? 'Usage:' : '      '} ${u}`), '', does, '', 'Options:');
    lines.push(...columns([
      ...flags.map((f): [string, string] => [f.value === undefined ? f.flag : `${f.flag} <${f.value}>`, f.does]),
      ['--help', 'Show this help.'],
    ]));
  }
  return lines.join('\n') + '\n';
}

// Returns { command, options } or throws AthanorError.
export function parseArgs(argv: string[]): Parsed {
  const [command, ...rest] = argv;
  if (command === undefined) throw new AthanorError('No subcommand given.', SUBCOMMANDS);
  if (command === '--version' && rest.length === 0) return { command: 'version', options: { json: false } };
  if (command === '--help' && rest.length === 0) return { command: 'help', options: { json: false } };
  if (!isCommand(command)) {
    throw new AthanorError(`unknown subcommand "${command}".`, SUBCOMMANDS);
  }
  const allowed: string[] = COMMANDS[command].flags.map((f) => f.flag);
  const options: CliOptions = { json: false };
  const names: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    if (command === 'run' && arg === '--') {
      const after = rest.slice(i + 1);
      if (after.length === 0) throw new AthanorError('There is nothing after --.', 'Give the command to run after it, or leave -- out.');
      // With no name before it, -- starts a whole command; after a name, the words are its arguments.
      if (names.length === 0) options.command = after;
      else options.args = after;
      break;
    }
    if (arg === '--help') return { command: 'help', options: { json: false, about: command } };
    if (arg.startsWith('-')) {
      if (!allowed.includes(arg)) {
        // Without its value, which can be a secret in --docker-option=--env=NAME=value.
        throw new AthanorError(`unknown flag "${arg.split('=', 1)[0]}" for athanor ${command}.`, `Use one of its flags: ${allowed.join(', ')}.`);
      }
      if (arg === '--json') options.json = true;
      else if (arg === '--untracked') options.untracked = true;
      else if (arg === '--ignored') {
        const value = rest[++i];
        if (value === undefined || value === '' || value.startsWith('-')) {
          throw new AthanorError('--ignored needs the path of a file or folder right after it.', 'Put one path right after each --ignored, such as --ignored notes.local.');
        }
        (options.ignored ??= []).push(value);
      }
      else if (arg === '--docker-option') {
        const value = rest[++i];
        if (value === undefined) {
          throw new AthanorError('--docker-option needs a docker run option right after it.', 'Put one option right after each --docker-option, such as --docker-option --gpus=all.');
        }
        (options.dockerOptions ??= []).push(value);
      }
      else if (arg === '--dry-run') options.dryRun = true;
      else if (arg === '--output') {
        const value = rest[++i];
        if (value === undefined || value === '' || value.startsWith('-')) {
          throw new AthanorError('--output needs a folder to copy into, which must not exist yet.', 'Put a folder name right after it, for example one under your user profile.');
        }
        options.output = value;
      }
      else if (arg === '--base') {
        const value = rest[++i];
        if (value === undefined || value === '' || value.startsWith('-')) {
          throw new AthanorError('--base needs the name of the branch to compare with right after it.', 'Put the branch name right after --base, such as --base origin/main.');
        }
        options.base = value;
      }
      else if (arg === '--config') {
        const value = rest[++i];
        if (value === undefined || value === '' || value.startsWith('-')) {
          throw new AthanorError('--config needs the path of a configuration file right after it.', 'Put the path right after --config, such as --config ../athanor.json.');
        }
        options.config = value;
      }
      else if (arg === '--port') {
        const value = rest[++i];
        if (value === undefined || !/^[1-9][0-9]*$/.test(value) || Number(value) > 65535) {
          throw new AthanorError('--port must be a whole number from 1 to 65535.', 'Give a port right after --port, such as --port 5000, or leave --port out and Docker picks one.');
        }
        options.port = Number(value);
      }
      else if (arg === '--max-wait') {
        options.maxWait = maxWaitMinutes(rest[++i], '--max-wait');
      }
      else if (arg === '--days') {
        const value = rest[++i];
        if (value === undefined || !/^[1-9][0-9]*$/.test(value)) {
          throw new AthanorError('--days must be a positive whole number of days.', 'Give a number right after --days, such as --days 30.');
        }
        options.days = Number(value);
      }
      continue;
    }
    if (command !== 'run' && command !== 'serve') throw new AthanorError(`athanor ${command} takes no names, but got "${arg}".`, `Run athanor ${command} with no names, such as athanor ${command} --json.`);
    names.push(arg);
  }
  if (command === 'serve') {
    if (names.length !== 1) {
      throw new AthanorError(names.length === 0
        ? 'athanor serve needs the name of one server from the configuration.'
        : `athanor serve takes one server name, but got ${names.length}: ${names.map(showTyped).join(', ')}.`,
      'Give one name from the configuration\'s servers, such as athanor serve dev.');
    }
  }
  if (names.length >= 1) options.name = names[0] as string;
  if (names.length > 1) options.extraNames = names.slice(1);
  return { command, options };
}

// The most minutes to wait for a slot, from --max-wait or ATHANOR_MAX_WAIT: a whole number from 1.
function maxWaitMinutes(value: string | undefined, from: string): number {
  if (value === undefined || !/^[1-9][0-9]*$/.test(value)) {
    throw new AthanorError(`${from} must be a whole number of minutes from 1.`, `Give a number of minutes, such as ${from === '--max-wait' ? '--max-wait 8' : 'ATHANOR_MAX_WAIT=8'}, or leave it out to wait as long as it takes.`);
  }
  return Number(value);
}

function errorResult(error: AthanorError): ErrorResult {
  return { schema: 1, outcome: 'error', exitCode: EXIT.setup, message: error.message, next: error.next };
}

function writeJson(object: unknown): void {
  process.stdout.write(JSON.stringify(object) + '\n');
}

function say(line: string): void {
  process.stderr.write(`athanor: ${line}\n`);
}

// A refusal's way out, on its own line after the message.
function sayNext(next: string | undefined, stderr: { write(chunk: string): unknown } = process.stderr): void {
  if (next !== undefined) stderr.write(`NEXT: ${next}\n`);
}

export async function main(argv: string[]): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof AthanorError)) throw error;
    say(error.message);
    sayNext(error.next);
    if (argv.includes('--json')) writeJson(argv[0] === 'serve' ? serveEnded({ outcome: 'error', exitCode: EXIT.setup, message: error.message, next: error.next }) : errorResult(error));
    return EXIT.setup;
  }
  const { command, options } = parsed;
  if (command === 'version') {
    process.stdout.write(version() + '\n');
    return 0;
  }
  if (command === 'help') {
    process.stdout.write(helpText(options.about));
    return 0;
  }
  const onProgress = (line: string): void => say(line);
  try {
    if (command === 'run') return await runCommand(options, onProgress);
    if (command === 'serve') return await serveProcess(options);
    if (command === 'status') {
      const result = await status();
      if (options.json) writeJson(result);
      else printStatus(result);
    } else {
      const result = await prune({ days: options.days, dryRun: options.dryRun });
      if (options.json) writeJson(result);
      else printPrune(result);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof AthanorError)) throw error;
    say(error.message);
    sayNext(error.next);
    if (options.json) writeJson(errorResult(error));
    return EXIT.setup;
  }
}

// The outside configuration (ADR 0039): the --config flag's path, else
// ATHANOR_CONFIG's, where an empty value counts as unset. A relative path is
// taken from the current folder.
function outsideConfig(flag: string | undefined, env: NodeJS.ProcessEnv, cwd: string): ConfigFile | undefined {
  const given = flag ?? (env.ATHANOR_CONFIG || undefined);
  if (given === undefined) return undefined;
  return { file: resolve(cwd, given), from: flag !== undefined ? 'flag' : 'environment', given };
}

async function runCommand(options: CliOptions, onProgress: (line: string) => void): Promise<number> {
  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  const signals = stopSignals();
  for (const s of signals) process.on(s, onSignal);
  try {
    const config = outsideConfig(options.config, process.env, process.cwd());
    // The flag wins; an empty variable counts as unset (docs/spec/04-claims-machine.md).
    const fromEnv = process.env.ATHANOR_MAX_WAIT;
    const maxWait = options.maxWait ?? (fromEnv !== undefined && fromEnv !== '' ? maxWaitMinutes(fromEnv, 'ATHANOR_MAX_WAIT') : undefined);
    const owner = process.env.ATHANOR_OWNER;
    const result = await run({
      ...(owner !== undefined && owner !== '' ? { owner } : {}),
      ...(maxWait !== undefined ? { maxWaitMinutes: maxWait } : {}),
      cwd: process.cwd(),
      ...(config !== undefined ? { config } : {}),
      name: options.name,
      command: options.command,
      args: options.args,
      extraNames: options.extraNames,
      output: options.output,
      untracked: options.untracked === true,
      ignored: options.ignored,
      dockerOptions: options.dockerOptions,
      ...(options.base !== undefined ? { base: options.base } : {}),
      signal: controller.signal,
      onProgress,
      stdout: options.json ? process.stderr : process.stdout,
      stderr: process.stderr,
    });
    if (options.json) writeJson(result);
    else {
      say(resultLine(result));
      sayNext(result.next);
    }
    return result.exitCode;
  } finally {
    for (const s of signals) process.off(s, onSignal);
  }
}

// The signals that stop a run or a server.
function stopSignals(): NodeJS.Signals[] {
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  if (process.platform === 'win32') signals.push('SIGBREAK');
  return signals;
}

async function serveProcess(options: CliOptions): Promise<number> {
  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  const signals = stopSignals();
  for (const s of signals) process.on(s, onSignal);
  try {
    return await serveCommand(options, {
      line: writeJson, say, stdout: process.stdout, stderr: process.stderr, signal: controller.signal,
    });
  } finally {
    for (const s of signals) process.off(s, onSignal);
  }
}

/** @internal What athanor serve writes and reads, so a test can stand in for the process (ADR 0003). */
export interface ServeIo {
  line(object: unknown): void;
  say(line: string): void;
  stdout: { write(chunk: Buffer | string): unknown };
  stderr: { write(chunk: Buffer | string): unknown };
  signal: AbortSignal;
  docker?: DockerCommand;
  prefix?: string;
  portWaitMs?: number;
  portPollMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

// The last JSON line of a serve, which every end writes, a failure before the
// server included. It is never run's error object.
function serveEnded(result: Pick<ServeResult, 'outcome' | 'exitCode' | 'ranMs' | 'message' | 'next'>): unknown {
  return {
    schema: 1, event: 'ended', outcome: result.outcome, exitCode: result.exitCode,
    ...(result.ranMs !== undefined ? { ranMs: result.ranMs } : {}),
    ...(result.message !== undefined ? { message: result.message } : {}),
    ...(result.next !== undefined ? { next: result.next } : {}),
  };
}

/** @internal Exported for tests (ADR 0003). */
export async function serveCommand(options: CliOptions, io: ServeIo): Promise<number> {
  const onServing = (s: Serving): void => {
    io.say(`serving ${s.server} at ${s.url} (stop with Ctrl-C).`);
    if (options.json) io.line({ schema: 1, event: 'serving', server: s.server, url: s.url, port: s.port, lock: s.lock, ...(s.config !== undefined ? { config: s.config } : {}) });
  };
  const cwd = io.cwd ?? process.cwd();
  const config = outsideConfig(options.config, io.env ?? process.env, cwd);
  const result = await serve({
    cwd,
    ...(config !== undefined ? { config } : {}),
    name: options.name as string,
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.dockerOptions !== undefined ? { dockerOptions: options.dockerOptions } : {}),
    signal: io.signal,
    onProgress: io.say,
    onServing,
    stdout: options.json ? io.stderr : io.stdout,
    stderr: io.stderr,
    ...(io.docker !== undefined ? { docker: io.docker } : {}),
    ...(io.prefix !== undefined ? { prefix: io.prefix } : {}),
    ...(io.portWaitMs !== undefined ? { portWaitMs: io.portWaitMs } : {}),
    ...(io.portPollMs !== undefined ? { portPollMs: io.portPollMs } : {}),
  });
  if (options.json) io.line(serveEnded(result));
  io.say(serveLine(result, config !== undefined));
  sayNext(result.next, io.stderr);
  return result.exitCode;
}

/** @internal The line printed when a server ends, exported for tests (ADR 0030). */
export function serveLine(result: ServeResult, outside = false): string {
  switch (result.outcome) {
    case 'stopped': return `the server was stopped and cleaned up (exit ${result.exitCode}).`;
    case 'exited': return `the server ended on its own (exit ${result.exitCode}).`;
    case 'memory': return `the memory limit ended the server (exit ${result.exitCode}). ${raiseMemory(outside)}`;
    default: return `athanor could not serve (exit ${result.exitCode}): ${result.message}`;
  }
}

// Which configuration a message sends the user to.
const configurationWords = (outside: boolean): string => `the ${outside ? 'outside' : 'repo'} configuration`;

// A --memory Docker option wins over the configuration's memory (ADR 0051).
const raiseMemory = (outside: boolean): string => `Raise memory in ${configurationWords(outside)}, or the --memory Docker option if one is set, or use less.`;

/** @internal The line printed for a run's result, exported for tests (ADR 0030). */
export function resultLine(result: RunResult): string {
  // The test ran and exited, but its outputs could not be copied: the message says both.
  if (result.testExitCode !== undefined) return `${result.message?.replace(/\.$/, '')} (exit ${result.exitCode}).`;
  switch (result.outcome) {
    case 'pass': return 'the test command passed (exit 0).';
    case 'fail': return `the test command failed with exit ${result.exitCode}.`;
    case 'timeout': return `the time limit ended the run (exit ${result.exitCode}). Raise timeoutMinutes, or find what hangs.`;
    case 'memory':
      if (result.containerExitCode !== undefined && result.containerExitCode !== EXIT.memory) {
        return `the test exited ${result.containerExitCode}, but the memory limit killed a process in the container during the run (exit ${result.exitCode}). The test's result may be incomplete. ${raiseMemory(result.config !== undefined)}`;
      }
      return `the memory limit ended the run (exit ${result.exitCode}). ${raiseMemory(result.config !== undefined)}`;
    case 'interrupted': return `the run was interrupted and cleaned up (exit ${result.exitCode}).`;
    case 'busy': return `${result.message} (exit ${result.exitCode}).`;
    default: return `athanor could not run the test (exit ${result.exitCode}): ${result.message}`;
  }
}

function printStatus(result: StatusResult): void {
  for (const line of statusLines(result)) {
    if (line.startsWith('NEXT: ')) process.stderr.write(line + '\n');
    else say(line);
  }
}

// Text from a run file or a label, with control characters shown as ?.
const shown = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');


const PHASE_WORDS: Record<string, string> = {
  config: 'reading its configuration', image: 'building the test image', snapshot: 'taking its snapshot',
  waiting: 'waiting', starting: 'starting its container', running: 'running', copying: 'copying its outputs', cleaning: 'cleaning up',
};

// One run's lines in status (docs/spec/04-claims-machine.md): who, what, where it has got, and a NEXT: line when its caller has ended.
function runLines(r: RunStatus, now: number): string[] {
  const iso = (t: number): string => new Date(t).toISOString();
  const where = `worktree ${shown(r.repo)}, branch ${shown(r.branch)}`;
  const who = r.owner !== undefined ? `${shown(r.owner)} (${where})` : where;
  const argv = shown(r.args.join(' '));
  const what = `${r.command !== null ? shown(r.command) : 'a command-line command'}${argv !== '' ? ` (${argv.length > 80 ? argv.slice(0, 79) + '…' : argv})` : ''}`;
  let head: string;
  let doing: string;
  if (!r.live) {
    head = `run pid ${r.pid}`;
    doing = `ended without cleaning up, last heard from at ${iso(r.heartbeatAt)}`;
  } else if (r.phase === 'waiting' && r.position !== undefined) {
    head = `waiting ${r.position}`;
    doing = `waiting since ${iso(r.waitingSince ?? r.phaseSince)}, ${span(now - (r.waitingSince ?? r.phaseSince))}`;
  } else if (r.phase === 'running') {
    head = r.slot !== undefined ? `slot ${r.slot}` : `run pid ${r.pid}`;
    const last = r.output.lastAt !== undefined ? `last output ${span(now - r.output.lastAt)} ago` : 'no output yet';
    doing = `running ${span(now - r.phaseSince)} of ${span(r.timeLimitSeconds * 1000)}, ${r.output.lines} line${r.output.lines === 1 ? '' : 's'}, ${last}, since ${iso(r.phaseSince)}`;
  } else {
    head = r.slot !== undefined ? `slot ${r.slot}` : `run pid ${r.pid}`;
    doing = `${PHASE_WORDS[r.phase] ?? shown(r.phase)} since ${iso(r.phaseSince)}`;
  }
  const lines = [`${head}: ${who}, ${what}, ${doing}${r.callerEnded ? `, its caller (pid ${r.parentPid}) has ended` : ''} (as the run reports).`];
  if (r.callerEnded) lines.push(`NEXT: stop pid ${r.pid} if nobody needs this run.`);
  return lines;
}

/** @internal The lines status prints, exported for tests (ADR 0003). */
export function statusLines(result: StatusResult, platform: NodeJS.Platform = process.platform, prefix = 'athanor'): string[] {
  const lines: string[] = [];
  // On macOS a lock is a port any program can take, so a lock held with no
  // usable answer says where to look. Elsewhere there is nothing to add, and
  // the lines keep their wording: such a slot still reads "free.".
  const unknownHolder = (kind: Kind, n: number): string | null => {
    const port = platform === 'darwin' ? lockPort(prefix, kind, n) : null;
    return port === null ? null : `held, by a program that gave no athanor answer, on 127.0.0.1:${port}. To see which, run lsof -nP -iTCP:${port} -sTCP:LISTEN.`;
  };
  const since = (started: number | undefined): string =>
    Number.isFinite(new Date(started as number).getTime()) ? new Date(started as number).toISOString() : 'an unknown time';
  lines.push(`run limit ${result.limit} (from ${result.limitSource}).`);
  for (const s of result.slots) {
    if (s.pid !== undefined) lines.push(`slot ${s.slot}: held by pid ${s.pid} for ${s.repo}, since ${since(s.started)}, limit ${s.limit} (as the holder reports).`);
    else lines.push(`slot ${s.slot}: ${(s.held && unknownHolder('slot', s.slot)) || 'free.'}`);
  }
  const now = Date.now();
  for (const r of result.runs) lines.push(...runLines(r, now));
  for (const c of result.containers) {
    if (!c.orphan) { lines.push(`container ${c.name} on slot ${c.slot}.`); continue; }
    // A container left behind says whose it was, from its labels (docs/spec/04-claims-machine.md).
    const whose = [c.owner !== undefined ? `owner ${shown(c.owner)}` : undefined, c.repo !== undefined ? `repo ${shown(c.repo)}` : undefined,
      c.command !== undefined ? `command ${shown(c.command)}` : undefined, c.started !== undefined ? `started ${shown(c.started)}` : undefined].filter(Boolean);
    lines.push(`container ${c.name} on slot ${c.slot}, an orphan: its slot is free${whose.length ? `; ${whose.join(', ')}` : ''}; ${c.running ? 'still running' : 'stopped'}.`);
    lines.push(`NEXT: docker rm -f ${c.name} removes it, or the next run on slot ${c.slot} does.`);
  }
  if (result.containers.length === 0) lines.push('no athanor containers.');
  lines.push(`server limit ${result.serverLimit} (from ${result.serverLimitSource}).`);
  for (const s of result.servers) {
    if (s.pid !== undefined) lines.push(`server ${s.server}: ${s.name} held by pid ${s.pid} for ${s.repo}${s.port !== undefined ? `, on port ${s.port}` : ''}, since ${since(s.started)} (as the holder reports).`);
    else if (s.held) lines.push(`server ${s.server}: ${unknownHolder('server', s.server) ?? 'held.'}`);
  }
  for (const c of result.serverContainers) lines.push(`server container ${c.name} on lock ${c.server}${c.orphan ? ', an orphan: its lock is free. docker rm -f -v ' + c.name + ' removes it, or the next athanor serve does' : ''}.`);
  return lines;
}

function printPrune(result: PruneResult): void {
  const verb = result.dryRun ? 'would remove' : 'removed';
  say(`${verb} ${result.removed.length} image${result.removed.length === 1 ? '' : 's'}${result.removed.length ? ': ' + result.removed.join(', ') : ''}; kept ${result.kept.length}.`);
}
