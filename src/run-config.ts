// The run configuration: everything a run needs from the repo configuration, or
// an outside configuration in its place, and the machine configuration,
// path-checked and ceiling-checked, with the source of each value, so every
// message names the file to fix.
import { readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { join, isAbsolute, dirname } from 'node:path';
import { AthanorError } from './errors.js';
import { insideRepo, insideConfigFolder, isUnder } from './paths.js';
import { checkOutputs, showName, showTyped } from './copy-out.js';
import { MAC_MOST_LOCKS } from './slots.js';
import { BREAKS_A_RUN, checkDockerOptions, isNetwork, joinDockerOptions } from './container-settings.js';
import { BREAKS_A_SERVER, portlessNetwork } from './serve-settings.js';

export const DEFAULTS = Object.freeze({
  maxRuns: 2,
  maxServers: 2,
  memory: '2g',
  timeoutMinutes: 30,
  pruneDays: 30,
  maxMemory: '8g',
  maxTimeoutMinutes: 120,
  maxOutputMegabytes: 1024,
  processes: 1024,
  maxProcesses: 1024,
});

// An outside configuration (ADR 0039): a configuration file named by --config
// or ATHANOR_CONFIG, read instead of the repo configuration.
export interface ConfigFile {
  // An absolute path.
  file: string;
  from: 'flag' | 'environment';
  // The path as the user gave it, for messages (default: file).
  given?: string;
}

// The outside configuration a run or a server used, as its result reports it.
export interface ConfigReport {
  file: string;
  from: 'flag' | 'environment';
  // The repo configuration it stands in for, when the repo has one.
  replaced?: 'athanor.json' | 'package.json';
}

const FROM_WORDS = { flag: '--config', environment: 'ATHANOR_CONFIG' } as const;

// The line every run and server with an outside configuration prints.
export function sourceLine({ from, replaced }: ConfigReport): string {
  return `using the configuration from ${FROM_WORDS[from]}${replaced === undefined ? '' : `, not the repo's ${replaced}`}.`;
}

// Where a value came from.
export type Source =
  | { kind: 'repo'; file: string; key?: string }
  | { kind: 'outside'; file: string; key?: string }
  | { kind: 'machine'; file: string }
  | { kind: 'default' };

interface Check {
  ok: (v: unknown) => boolean;
  rule: string;
}

const positiveInteger: Check = { ok: (v) => Number.isInteger(v) && (v as number) > 0, rule: 'must be a positive whole number' };
const positiveNumber: Check = { ok: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, rule: 'must be a number greater than 0' };
// 4194304 is the Linux kernel's largest process limit. Below about 5, athanor's
// own boot in the container cannot start its processes, the timer among them;
// 16 leaves headroom (ADR 0028). Docker reads 0 and -1 as no limit.
const processCount: Check = {
  ok: (v) => Number.isInteger(v) && (v as number) >= 16 && (v as number) <= 4194304,
  rule: 'must be a whole number from 16 to 4194304',
};
const memory = (example: string): Check => ({
  ok: (v) => typeof v === 'string' && /^[0-9]*[1-9][0-9]*[mg]$/.test(v),
  rule: `must be digits followed by m or g, such as ${example}`,
});

// The one table of configuration keys: which file may set each, and the check
// for its value. Messages list the keys in this order. The repo-only keys are
// checked by checkRepoValues. allowPlainTcp and allowRemoteDocker are
// machine-only, so a repo cannot open a plain tcp endpoint, or a Docker engine
// or builder off this machine, for itself (ADR 0013, ADR 0021).
const KEYS = {
  dockerfile: { repo: true, machine: false },
  context: { repo: true, machine: false },
  inputs: { repo: true, machine: false },
  commands: { repo: true, machine: false },
  servers: { repo: true, machine: false },
  memory: { repo: true, machine: true, check: memory('512m or 2g') },
  cpus: { repo: true, machine: true, check: positiveNumber },
  timeoutMinutes: { repo: true, machine: true, check: positiveNumber },
  processes: { repo: true, machine: true, check: processCount },
  maxRuns: { repo: false, machine: true, check: positiveInteger },
  maxServers: { repo: false, machine: true, check: positiveInteger },
  pruneDays: { repo: false, machine: true, check: positiveInteger },
  maxMemory: { repo: false, machine: true, check: memory('8g') },
  maxCpus: { repo: false, machine: true, check: positiveNumber },
  maxTimeoutMinutes: { repo: false, machine: true, check: positiveNumber },
  maxProcesses: { repo: false, machine: true, check: processCount },
  allowPlainTcp: { repo: false, machine: true, check: { ok: (v) => typeof v === 'boolean', rule: 'must be true or false' } },
  allowRemoteDocker: { repo: false, machine: true, check: { ok: (v) => typeof v === 'boolean', rule: 'must be true or false' } },
  maxOutputMegabytes: { repo: false, machine: true, check: positiveInteger },
  dockerOptions: { repo: true, machine: true, check: { ok: (v) => Array.isArray(v) && v.every((o) => typeof o === 'string'), rule: 'must be a list of strings, such as ["--gpus=all"]' } },
} satisfies Record<string, KeyRule>;

interface KeyRule {
  repo: boolean;
  machine: boolean;
  check?: Check;
}

type Key = keyof typeof KEYS;
const RULES: Record<Key, KeyRule> = KEYS;
const keysFor = (file: 'repo' | 'machine'): Key[] => (Object.keys(RULES) as Key[]).filter((k) => RULES[k][file]);
const REPO_KEYS = keysFor('repo');
const MACHINE_KEYS = keysFor('machine');
const checkOf = (key: Key): Check | undefined => RULES[key].check;

export interface MachineValues {
  memory: string;
  cpus: number;
  timeoutMinutes: number;
  processes: number;
  maxRuns: number;
  maxServers: number;
  pruneDays: number;
  maxMemory: string;
  maxCpus: number;
  maxTimeoutMinutes: number;
  maxProcesses: number;
  allowPlainTcp: boolean;
  allowRemoteDocker: boolean;
  maxOutputMegabytes: number;
  dockerOptions: string[];
}

// The machine configuration: its file, which may not exist, and its checked values.
export interface MachineConfig {
  file: string;
  values: Partial<MachineValues>;
}

// A command in object form (ADR 0023): its argv, whether it takes arguments,
// its outputs, limits of its own, and the base it carries (ADR 0032).
interface CommandObject {
  argv: string[];
  args?: boolean;
  outputs?: string[];
  memory?: string;
  cpus?: number;
  timeoutMinutes?: number;
  processes?: number;
  dockerOptions?: string[];
  base?: string;
}

// A server (issue 35): the command that serves, the container port it listens
// on, the repo folders it may write, and limits of its own.
interface ServerObject {
  argv: string[];
  port: number;
  writable?: string[];
  memory?: string;
  cpus?: number;
  processes?: number;
  dockerOptions?: string[];
}

const SERVER_KEYS = ['argv', 'port', 'writable', 'memory', 'cpus', 'processes', 'dockerOptions'];
const COMMAND_KEYS =['argv', 'args', 'outputs', 'memory', 'cpus', 'timeoutMinutes', 'processes', 'dockerOptions', 'base'];

// Why a base name is refused before git sees it, or null when it may go on to
// be resolved (ADR 0032). It must read as one plain ref name: never an option
// and never revision syntax.
export function baseNameProblem(name: string): string | null {
  if (name === '') return 'it is empty';
  if (name.startsWith('-')) return 'it starts with "-"';
  if (name.includes(' ')) return 'it holds a space';
  const syntax = name.match(/[~^:?*[\\]/);
  if (syntax) return `it holds "${syntax[0]}", which git reads as revision syntax`;
  if (name.includes('@{')) return 'it holds "@{", which git reads as revision syntax';
  if (name.includes('..')) return 'it holds "..", which git reads as a range';
  return null;
}

const BASE_HINT = 'Name a remote-tracking branch or a tag, such as origin/main.';

// A build path: a string is a repo-relative path in the tested repo, and the
// object form, which only an outside configuration takes, a path in the
// configuration folder (ADR 0039).
export type BuildPath = string | { config: string };

interface RepoValues {
  dockerfile: BuildPath;
  context?: BuildPath;
  inputs?: BuildPath[];
  commands: Record<string, string[] | CommandObject>;
  servers?: Record<string, ServerObject>;
  memory?: string;
  cpus?: number;
  timeoutMinutes?: number;
  processes?: number;
  dockerOptions?: string[];
}

// cpus is unset when neither file sets it and the machine sets no maxCpus: the
// container then gets no CPU limit (ADR 0017).
export interface Limits {
  memory: string;
  cpus?: number;
  timeoutMinutes: number;
  processes: number;
}

type LimitKey = keyof Limits;

export interface RunConfig {
  // Paths with forward slashes: a string is relative to the repo, the object
  // form to configFolder, which is set when the configuration is an outside
  // one. Each is checked to stay inside its folder.
  build: { dockerfile: BuildPath; context: BuildPath; inputs: BuildPath[]; dockerfileInContext: string; configFolder?: string };
  // The dockerfile as the configuration spells it, for progress messages.
  dockerfileAsSet: string;
  // The argument array that runs: the command's argv, then the caller's arguments.
  command: string[];
  // Every place's Docker options, joined (ADR 0051, ADR 0052).
  dockerOptions: string[];
  limits: Limits;
  timeLimitSeconds: number;
  docker: { allowPlainTcp: boolean; allowRemoteDocker: boolean; machineFile: string };
  // The paths the command declares for copy-out, relative to the work folder.
  outputs: string[];
  // The most bytes copy-out reads from the container, from the machine configuration.
  maxOutputBytes: number;
  // A command's own limit names its key: commands.<name>.<key>.
  from: Record<LimitKey | 'allowPlainTcp' | 'allowRemoteDocker', Source>;
  // The base to carry, when one is named (ADR 0032): the name as given, whether
  // it came from a command's base key (which may name only a remote-tracking
  // branch or a tag), and the name as a message shows it, with where it was
  // set.
  base?: { name: string; fromKey: boolean; label: string };
}

// What the caller asked to run. `extraNames` are words given after the name
// without --, which the CLI passes on so the message can say how to give them.
export interface RunRequest {
  name?: string;
  command?: string[];
  args?: string[];
  extraNames?: string[];
  // The --base flag's name, which overrides the command's base key.
  base?: string;
  // The --docker-option flags' values.
  dockerOptions?: string[];
}

// The lead of every message about more than one name given without --.
function oneNameLead(name: string, extraNames: string[]): string {
  const names = [name, ...extraNames];
  return `athanor run takes one command name, but got ${names.length}: ${names.join(', ')}.`;
}

export function memoryBytes(value: string): number {
  const n = Number(value.slice(0, -1));
  return n * (value.endsWith('g') ? 1024 ** 3 : 1024 ** 2);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// The JSON in a file a person may have written. Windows PowerShell 5.1 and older
// Notepad start a UTF-8 file with a byte order mark, which JSON.parse refuses.
function parseJsonFile(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

// The optional config.json in the state folder. Missing means no values.
export function readMachineConfig(home: string): MachineConfig {
  const file = join(home, 'config.json');
  if (!existsSync(file)) return { file, values: {} };
  const where = `The machine configuration file ${file}`;
  let parsed: unknown;
  try {
    parsed = parseJsonFile(readFileSync(file, 'utf8'));
  } catch {
    throw new AthanorError(`${where} is not valid JSON.`, 'Fix it, or delete it to use the defaults.');
  }
  if (!isObject(parsed)) throw new AthanorError(`${where} must hold one JSON object.`, 'Make it one JSON object, such as { "maxRuns": 2 }, or delete it to use the defaults.');
  for (const [key, value] of Object.entries(parsed)) {
    // A list lookup, so "constructor" or "__proto__" is not found on a prototype.
    if (!MACHINE_KEYS.includes(key as Key)) {
      throw new AthanorError(`${where} has an unknown key "${showName(key)}". Its keys are: ${MACHINE_KEYS.join(', ')}.`, 'Remove the key from that file, or fix its spelling.');
    }
    const check = checkOf(key as Key);
    if (check && !check.ok(value)) throw new AthanorError(`${where}: ${key} ${check.rule}.`, `Fix ${key} in that file, then run again.`);
  }
  return { file, values: parsed as Partial<MachineValues> };
}

// Whether a limit is more locks than athanor can hold: only macOS has a most.
const aboveMost = (limit: number, platform: NodeJS.Platform): boolean => platform === 'darwin' && limit > MAC_MOST_LOCKS;

// A machine file limit, refused when it is more than athanor can hold.
function fileLimit(machine: MachineConfig, key: 'maxRuns' | 'maxServers', value: number, platform: NodeJS.Platform): { limit: number; source: 'file' } {
  if (aboveMost(value, platform)) {
    throw new AthanorError(`${key} ${value} in ${machine.file} is above ${MAC_MOST_LOCKS}, the most athanor can hold on macOS.`, `Set it to ${MAC_MOST_LOCKS} or less.`);
  }
  return { limit: value, source: 'file' };
}

// The run limit and where it came from: environment, file or default.
export function resolveRunLimit(env: NodeJS.ProcessEnv, machine: MachineConfig, platform: NodeJS.Platform = process.platform): { limit: number; source: 'environment' | 'file' | 'default' } {
  if (env.ATHANOR_MAX_RUNS !== undefined) {
    const raw = env.ATHANOR_MAX_RUNS;
    if (!/^[1-9][0-9]*$/.test(raw)) {
      throw new AthanorError(`ATHANOR_MAX_RUNS is "${raw}", but it must be a positive whole number, such as 2.`, 'Fix or unset it.');
    }
    if (aboveMost(Number(raw), platform)) {
      throw new AthanorError(`ATHANOR_MAX_RUNS is ${raw}, but athanor can hold at most ${MAC_MOST_LOCKS} runs on macOS.`, `Set it to ${MAC_MOST_LOCKS} or less.`);
    }
    return { limit: Number(raw), source: 'environment' };
  }
  if (machine.values.maxRuns !== undefined) return fileLimit(machine, 'maxRuns', machine.values.maxRuns, platform);
  return { limit: DEFAULTS.maxRuns, source: 'default' };
}

// One configuration file at the repo root, as text. Its real path must be inside
// the repo. Whatever goes wrong, the message holds no file content, no system
// error text and no host path.
function readRootFile(root: string, file: string): string {
  try {
    return readFileSync(join(realpathSync.native(root), insideRepo(root, file, file, file)), 'utf8');
  } catch {
    throw new AthanorError(`${file} at the repo root could not be read.`, 'Make it a regular file inside the repo that you can read, then run again.');
  }
}

const PACKAGE_KEY = 'athanor';
const PACKAGE_PLACE = `the "${PACKAGE_KEY}" key in package.json`;
// The same words at the start of a sentence.
const PACKAGE_PLACE_LEAD = `The "${PACKAGE_KEY}" key in package.json`;

// The configuration a run or a server reads, validated. `place` names where it
// was read, for every message that sends the user back to it.
export interface Configuration {
  source: Source & { kind: 'repo' | 'outside' };
  values: RepoValues;
  place: string;
  // Set when the configuration is an outside one.
  outside?: ConfigReport;
  // The outside configuration file's folder.
  folder?: string;
}

// The outside configuration when one is named, and the repo's own otherwise.
// With an outside one, nothing else of the repo's configuration is read beyond
// which file it stands in for.
export function loadConfiguration(root: string, outside?: ConfigFile): Configuration {
  return outside === undefined ? readRepoConfig(root) : readOutsideConfig(root, outside);
}

function readOutsideConfig(root: string, { file, from, given }: ConfigFile): Configuration {
  if (!isAbsolute(file)) {
    throw new AthanorError(`The configuration file "${showName(file)}" is not an absolute path.`, 'Give config.file as an absolute path, then run again.');
  }
  const named = `configuration file ${showName(given ?? file)} (from ${FROM_WORDS[from]})`;
  const place = `the ${named}`;
  const lead = `The ${named}`;
  let text: string;
  try {
    // Checked first: reading something such as a pipe would never end.
    if (!statSync(file).isFile()) throw new Error('not a file');
    text = readFileSync(file, 'utf8');
  } catch {
    throw new AthanorError(`${lead} could not be read.`, 'Make it a regular file you can read, then run again.');
  }
  let config: unknown;
  try {
    config = parseJsonFile(text);
  } catch {
    throw new AthanorError(`${lead} is not valid JSON.`, 'Fix it, then run again.');
  }
  if (!isObject(config)) throw new AthanorError(`${lead} must hold one JSON object, such as { "dockerfile": "test/Dockerfile", "commands": { "test": ["npm", "test"] } }.`, 'Fix it, then run again.');
  const values = checkRepoValues(config, place, lead, true);
  const replaced = replacedConfig(root);
  return { source: { kind: 'outside', file }, values, place, folder: dirname(file), outside: { file, from, ...(replaced !== undefined ? { replaced } : {}) } };
}

// The repo configuration an outside one stands in for. A package.json that
// cannot be read or parsed counts as having none: nothing here is an error.
function replacedConfig(root: string): ConfigReport['replaced'] {
  if (existsSync(join(root, 'athanor.json'))) return 'athanor.json';
  try {
    const pkg: unknown = parseJsonFile(readRootFile(root, 'package.json'));
    return isObject(pkg) && Object.hasOwn(pkg, PACKAGE_KEY) ? 'package.json' : undefined;
  } catch {
    return undefined;
  }
}

// The repo configuration, validated: athanor.json, or the athanor key in the
// package.json at the repo root, never both.
function readRepoConfig(root: string): Configuration {
  const hasJson = existsSync(join(root, 'athanor.json'));
  let pkg: unknown;
  if (existsSync(join(root, 'package.json'))) {
    const text = readRootFile(root, 'package.json');
    try {
      pkg = parseJsonFile(text);
    } catch {
      throw new AthanorError(hasJson
        ? `package.json at the repo root is not valid JSON, so athanor cannot tell whether it also has an "${PACKAGE_KEY}" key next to athanor.json.`
        : 'package.json at the repo root is not valid JSON.', 'Fix it, then run again.');
    }
  }
  const hasKey = isObject(pkg) && Object.hasOwn(pkg, PACKAGE_KEY);
  if (hasJson && hasKey) {
    throw new AthanorError(`The repo has both athanor.json and ${PACKAGE_PLACE}.`, 'Keep one, and delete the other, then run again.');
  }
  if (!hasJson && !hasKey) {
    throw new AthanorError('There is no repo configuration.', `Add an athanor.json at the repo root, or an "${PACKAGE_KEY}" key in package.json, with at least "dockerfile" and "commands", as the README shows.`);
  }
  let config: unknown;
  let source: Source & { kind: 'repo' };
  let place: string;
  let lead: string;
  if (hasJson) {
    source = { kind: 'repo', file: 'athanor.json' };
    place = lead = 'athanor.json';
    const text = readRootFile(root, 'athanor.json');
    try {
      config = parseJsonFile(text);
    } catch {
      throw new AthanorError('athanor.json at the repo root is not valid JSON.', 'Fix it, then run again.');
    }
    if (!isObject(config)) throw new AthanorError('athanor.json must hold one JSON object, such as { "dockerfile": "test/Dockerfile", "commands": { "test": ["npm", "test"] } }.', 'Fix it, then run again.');
  } else {
    source = { kind: 'repo', file: 'package.json', key: PACKAGE_KEY };
    place = PACKAGE_PLACE;
    lead = PACKAGE_PLACE_LEAD;
    config = (pkg as Record<string, unknown>)[PACKAGE_KEY];
    if (!isObject(config)) throw new AthanorError(`${lead} must be an object.`, 'Make it an object with at least "dockerfile" and "commands", as the README shows.');
  }
  return { source, values: checkRepoValues(config, place, lead), place };
}

const isPathString = (v: unknown): boolean => typeof v === 'string' && v !== '';
const isObjectForm = (v: unknown): boolean => isObject(v) && Object.hasOwn(v, 'config');
const isBuildPath = (v: unknown, outside: boolean): boolean =>
  isPathString(v) || (outside && isObjectForm(v) && Object.keys(v as object).length === 1 && isPathString((v as { config: unknown }).config));

// The checks on a configuration object, whichever place it came from. `lead` is
// the place as it starts a sentence. Only an outside one takes the object form
// of a build path.
function checkRepoValues(config: Record<string, unknown>, place: string, lead: string, outside = false): RepoValues {
  for (const k of Object.keys(config)) {
    if (!REPO_KEYS.includes(k as Key)) {
      throw new AthanorError(`${lead} has an unknown key "${showName(k)}". Its keys are: ${REPO_KEYS.join(', ')}.`, 'Remove the key, or fix its spelling.');
    }
  }
  if (!outside) {
    for (const k of ['dockerfile', 'context', 'inputs'] as const) {
      const value = config[k];
      if (k === 'inputs' ? Array.isArray(value) && value.some(isObjectForm) : isObjectForm(value)) {
        throw new AthanorError(`"${k}" in ${place} must be a repo-relative path; { "config": ... } works only in an outside configuration.`, `Give ${k} as a path relative to the repo root, or name an outside configuration with --config.`);
      }
    }
  }
  const objectForm = outside ? ', or { "config": "<path>" } for one in the configuration folder' : '';
  if (!isBuildPath(config.dockerfile, outside)) {
    throw new AthanorError(`"dockerfile" is required in ${place}: the repo-relative path of the Dockerfile${objectForm}.`, 'Set "dockerfile", then run again.');
  }
  if (config.context !== undefined && !isBuildPath(config.context, outside)) {
    throw new AthanorError(`In ${place}, context must be a repo-relative path string${objectForm}.`, 'Fix context, then run again.');
  }
  if (config.inputs !== undefined && (!Array.isArray(config.inputs) || !config.inputs.every((p) => isBuildPath(p, outside)))) {
    throw new AthanorError(`In ${place}, inputs must be a list of repo-relative paths, such as ["package-lock.json"]${outside ? '; each entry may also be { "config": "<path>" }, for a file in the configuration folder' : ''}.`, 'Fix inputs, then run again.');
  }
  if (!isObject(config.commands) || Object.keys(config.commands).length === 0) {
    throw new AthanorError(`In ${place}, commands must map names to argument arrays, such as { "test": ["npm", "test"] }.`, 'Fix commands, then run again.');
  }
  for (const [name, command] of Object.entries(config.commands)) checkCommand(name, command, place, lead);
  if (config.servers !== undefined) {
    if (!isObject(config.servers)) {
      throw new AthanorError(`In ${place}, servers must map names to server objects, such as { "dev": { "argv": ["npm", "run", "dev"], "port": 3000 } }.`, 'Fix servers, then run again.');
    }
    for (const [name, server] of Object.entries(config.servers)) {
      if (Object.hasOwn(config.commands, name)) {
        throw new AthanorError(`In ${place}, "${showName(name)}" is both commands.${showName(name)} and servers.${showName(name)}.`, 'Rename one, so a name means one thing.');
      }
      checkServer(name, server, place, lead);
    }
  }
  for (const k of REPO_KEYS) {
    const check = checkOf(k);
    if (check && config[k] !== undefined && !check.ok(config[k])) {
      throw new AthanorError(`In ${place}, ${k} ${check.rule}.`, `Fix ${k}, then run again.`);
    }
  }
  return config as unknown as RepoValues;
}

const isStrings = (v: unknown): boolean => Array.isArray(v) && v.length > 0 && v.every((a) => typeof a === 'string');

// One entry of commands: an argument array, or an object (ADR 0023). Every
// command gets the shape checks, whether or not it runs. Its name is shown
// escaped, as every quoted name is.
function checkCommand(rawName: string, command: unknown, place: string, lead: string): void {
  const name = showName(rawName);
  if (!isObject(command)) {
    if (!isStrings(command)) {
      throw new AthanorError(`In ${place}, commands.${name} must be an array of strings, such as ["npm", "test"], or an object with "argv". A single string is not allowed, because athanor never uses a shell.`, 'Split the command into its words, one string each, then run again.');
    }
    return;
  }
  for (const k of Object.keys(command)) {
    if (!COMMAND_KEYS.includes(k)) {
      throw new AthanorError(`${lead} has an unknown key "commands.${name}.${showName(k)}". A command's keys are: ${COMMAND_KEYS.join(', ')}.`, 'Remove the key, or fix its spelling.');
    }
  }
  if (!isStrings(command.argv)) {
    throw new AthanorError(`In ${place}, commands.${name}.argv must be an array of strings, such as ["npm", "test"]. A single string is not allowed, because athanor never uses a shell.`, 'Split the command into its words, one string each, then run again.');
  }
  if (command.args !== undefined && typeof command.args !== 'boolean') {
    throw new AthanorError(`In ${place}, commands.${name}.args must be true or false.`, 'Set it to true or false, or leave it out.');
  }
  if (command.outputs !== undefined) {
    const problem = checkOutputs(command.outputs);
    if (problem) throw new AthanorError(`In ${place}, commands.${name}.outputs ${problem}.`, 'Fix the outputs list, then run again.');
  }
  for (const k of ['memory', 'cpus', 'timeoutMinutes', 'processes', 'dockerOptions'] as const) {
    const check = checkOf(k);
    if (check && command[k] !== undefined && !check.ok(command[k])) {
      throw new AthanorError(`In ${place}, commands.${name}.${k} ${check.rule}.`, `Fix ${k} on that command, then run again.`);
    }
  }
  if (command.base !== undefined) {
    if (typeof command.base !== 'string') {
      throw new AthanorError(`In ${place}, commands.${name}.base must be a string, the name of a remote-tracking branch or a tag, such as "origin/main".`, 'Fix base on that command, then run again.');
    }
    const problem = baseNameProblem(command.base);
    if (problem) {
      throw new AthanorError(`In ${place}, commands.${name}.base "${showName(command.base)}" is not a ref name athanor takes: ${problem}.`, BASE_HINT);
    }
  }
}

interface Picked {
  value: unknown;
  source: Source;
}

// Where the Dockerfile goes in a build context from the tested repo when it
// comes from the configuration folder.
export const SIDE_DOCKERFILE = '.athanor-dockerfile';

const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');

// A Dockerfile's path inside its context, both from the same folder.
function within(context: string, dockerfile: string, shown: string, shownContext: string, where: string): string {
  if (!isUnder(context, dockerfile)) {
    throw new AthanorError(`The Dockerfile "${shown}" is outside the context folder "${shownContext}".`, `Move it into the context, or widen the context in ${where}.`);
  }
  return context === '.' ? dockerfile : dockerfile.slice(context.length + 1);
}

// The build part of the configuration: the Dockerfile, its context and the
// inputs, as paths with forward slashes, each from the tested repo or from the
// configuration folder (ADR 0039).
function resolveBuild(root: string, { values: repo, place: where, folder }: Configuration): RunConfig['build'] {
  const side = (path: { config: string }, key: string, kind: 'file' | 'folder'): { config: string } =>
    ({ config: insideConfigFolder(folder as string, path.config, key, where, kind) });
  const place = (path: BuildPath, key: string, kind: 'file' | 'folder'): BuildPath =>
    (typeof path === 'string' ? insideRepo(root, path, key, where) : side(path, key, kind));
  const dockerfile = place(repo.dockerfile, 'dockerfile', 'file');
  const given = repo.context !== undefined ? place(repo.context, 'context', 'folder') : undefined;
  const inputs = (repo.inputs ?? []).map((p) => place(p, 'inputs', 'file'));
  const shown = showName(typeof repo.dockerfile === 'string' ? repo.dockerfile : repo.dockerfile.config);
  let context: BuildPath;
  let dockerfileInContext: string;
  if (typeof dockerfile === 'string') {
    if (given !== undefined && typeof given !== 'string') {
      throw new AthanorError(`In ${where}, context is in the configuration folder, but the Dockerfile "${shown}" is in the tested repo, and a repo Dockerfile can't be inside a context in the configuration folder.`, 'Give dockerfile as { "config": "<path>" }, or context as a repo path.');
    }
    context = given ?? parentOf(dockerfile);
    dockerfileInContext = within(context as string, dockerfile, shown, context as string, where);
  } else if (typeof given === 'string') {
    context = given;
    dockerfileInContext = SIDE_DOCKERFILE;
  } else {
    context = given ?? { config: parentOf(dockerfile.config) };
    dockerfileInContext = within((context as { config: string }).config, dockerfile.config, shown, (context as { config: string }).config, where);
  }
  return { dockerfile, context, inputs, dockerfileInContext, ...(folder !== undefined ? { configFolder: folder } : {}) };
}

// The Dockerfile as progress messages show it.
const shownDockerfile = (path: BuildPath): string => (typeof path === 'string' ? path : `${showName(path.config)} in the configuration folder`);

// Per-run limits: the command's (or server's) own, then the repo's, then the
// machine file, then the defaults, each held to the machine's ceilings. cpus
// has no default, and maxCpus has none either: when the machine sets it, it is
// also the cpus of a run that sets none. processes defaults to the smaller of
// 1024 and maxProcesses, so a raised ceiling never raises it (ADR 0028).
// The -- form takes the repo's values. Only the keys asked for are picked and
// checked, so a server, which has no time limit, leaves timeoutMinutes out.
function resolveLimits(
  keys: LimitKey[],
  machine: MachineConfig,
  repo: RepoValues,
  repoSource: Configuration['source'],
  own: { values: Partial<Record<LimitKey, unknown>>; label: string } | undefined,
  where: string,
): { limits: Partial<Limits>; picked: Partial<Record<LimitKey, Picked>> } {
  const machineSource: Source = { kind: 'machine', file: machine.file };
  const placeOf = (source: Source): string => (source.kind === 'machine' ? `the machine configuration file ${source.file}` : where);
  const pick = (key: LimitKey): Picked => {
    if (own?.values[key] !== undefined) return { value: own.values[key], source: { ...repoSource, key: `${own.label}.${key}` } };
    if (repo[key] !== undefined) return { value: repo[key], source: repoSource };
    if (machine.values[key] !== undefined) return { value: machine.values[key], source: machineSource };
    if (key === 'cpus') {
      const cap = machine.values.maxCpus;
      return cap !== undefined ? { value: cap, source: machineSource } : { value: undefined, source: { kind: 'default' } };
    }
    if (key === 'processes') {
      const cap = machine.values.maxProcesses;
      if (cap !== undefined && cap < DEFAULTS.processes) return { value: cap, source: machineSource };
    }
    return { value: DEFAULTS[key as Exclude<LimitKey, 'cpus'>], source: { kind: 'default' } };
  };
  const picked: Partial<Record<LimitKey, Picked>> = {};
  const limits: Record<string, unknown> = {};
  for (const key of keys) {
    picked[key] = pick(key);
    limits[key] = picked[key]!.value;
  }
  const ceilings = {
    maxMemory: machine.values.maxMemory ?? DEFAULTS.maxMemory,
    maxCpus: machine.values.maxCpus,
    maxTimeoutMinutes: machine.values.maxTimeoutMinutes ?? DEFAULTS.maxTimeoutMinutes,
    maxProcesses: machine.values.maxProcesses ?? DEFAULTS.maxProcesses,
  };
  const over = (key: LimitKey, ceilingKey: keyof typeof ceilings, above: boolean): void => {
    if (keys.includes(key) && above) {
      const source = picked[key]!.source;
      const label = (source.kind === 'repo' || source.kind === 'outside') && (source.key?.startsWith('commands.') || source.key?.startsWith('servers.')) ? source.key : key;
      throw new AthanorError(`${label} ${limits[key]} is above the machine ceiling ${ceilingKey} ${ceilings[ceilingKey]}.`, `Lower it in ${placeOf(source)}, or raise ${ceilingKey} in the machine configuration.`);
    }
  };
  const l = limits as Partial<Limits>;
  over('memory', 'maxMemory', l.memory !== undefined && memoryBytes(l.memory) > memoryBytes(ceilings.maxMemory));
  over('cpus', 'maxCpus', ceilings.maxCpus !== undefined && l.cpus !== undefined && l.cpus > ceilings.maxCpus);
  over('timeoutMinutes', 'maxTimeoutMinutes', l.timeoutMinutes !== undefined && l.timeoutMinutes > ceilings.maxTimeoutMinutes);
  over('processes', 'maxProcesses', l.processes !== undefined && l.processes > ceilings.maxProcesses);
  return { limits: l, picked };
}

// One entry of servers (issue 35). Every server gets the shape checks, whether or not it serves.
function checkServer(rawName: string, server: unknown, place: string, lead: string): void {
  const name = showName(rawName);
  if (!isObject(server)) {
    throw new AthanorError(`In ${place}, servers.${name} must be an object with "argv" and "port".`, 'Fix that server, then run again.');
  }
  for (const k of Object.keys(server)) {
    if (!SERVER_KEYS.includes(k)) {
      throw new AthanorError(`${lead} has an unknown key "servers.${name}.${showName(k)}". A server's keys are: ${SERVER_KEYS.join(', ')}.`, 'Remove the key, or fix its spelling.');
    }
  }
  if (!isStrings(server.argv)) {
    throw new AthanorError(`In ${place}, servers.${name}.argv must be an array of strings, such as ["npm", "run", "dev"]. A single string is not allowed, because athanor never uses a shell.`, 'Split the command into its words, one string each, then run again.');
  }
  if (!Number.isInteger(server.port) || (server.port as number) < 1 || (server.port as number) > 65535) {
    throw new AthanorError(`In ${place}, servers.${name}.port must be a whole number from 1 to 65535: the port the server listens on inside the container.`, 'Fix port on that server, then run again.');
  }
  if (server.writable !== undefined) {
    const problem = checkOutputs(server.writable);
    if (problem) throw new AthanorError(`In ${place}, servers.${name}.writable ${problem.replaceAll('work folder', 'repo root')}.`, 'Fix the writable list, then run again.');
    // A comma would add options to the volume's --mount.
    if ((server.writable as string[]).some((p) => p.includes(','))) {
      throw new AthanorError(`In ${place}, servers.${name}.writable must not hold a comma: the mount cannot carry one.`, 'Rename the folder, or remove it from the list.');
    }
  }
  for (const k of ['memory', 'cpus', 'processes', 'dockerOptions'] as const) {
    const check = checkOf(k);
    if (check && server[k] !== undefined && !check.ok(server[k])) {
      throw new AthanorError(`In ${place}, servers.${name}.${k} ${check.rule}.`, `Fix ${k} on that server, then run again.`);
    }
  }
}

// The server limit and where it came from: the machine file or the default.
export function resolveServerLimit(machine: MachineConfig, platform: NodeJS.Platform = process.platform): { limit: number; source: 'file' | 'default' } {
  if (machine.values.maxServers !== undefined) return fileLimit(machine, 'maxServers', machine.values.maxServers, platform);
  return { limit: DEFAULTS.maxServers, source: 'default' };
}

// Everything `athanor serve` needs from the configuration (issue 35).
export interface ServerConfig {
  build: RunConfig['build'];
  dockerfileAsSet: string;
  argv: string[];
  // The container port the server listens on.
  port: number;
  // Repo-relative folder paths, in configured order.
  writable: string[];
  limits: Pick<Limits, 'memory' | 'cpus' | 'processes'>;
  docker: RunConfig['docker'];
  // Every place's Docker options, in the order that lets the last one win.
  dockerOptions: string[];
  // The server names, for messages.
  names: string[];
}

// The Docker options of the repo, its command's or server's own entry, the
// machine and the command line, checked and joined.
function dockerOptionsOf(what: 'run' | 'server', repo: Configuration, own: { key: string; options?: string[] }, machine: MachineConfig, line: string[] = []): string[] {
  const breaks = what === 'run' ? BREAKS_A_RUN : BREAKS_A_SERVER;
  return joinDockerOptions([
    checkDockerOptions(repo.values.dockerOptions ?? [], repo.place, what, breaks),
    checkDockerOptions(own.options ?? [], `${own.key} in ${repo.place}`, what, breaks),
    checkDockerOptions(machine.values.dockerOptions ?? [], `the machine configuration file ${machine.file}`, what, breaks),
    checkDockerOptions(line, 'the command line', what, breaks),
  ]);
}

export function resolveServerConfig(root: string, machine: MachineConfig, name: string, configuration: Configuration = loadConfiguration(root), lineOptions: string[] = []): ServerConfig {
  const { source: repoSource, values: repo, place: where } = configuration;
  const servers = repo.servers ?? {};
  if (!Object.hasOwn(servers, name)) {
    const names = Object.keys(servers).map(showName);
    throw new AthanorError(
      `There is no server named "${showTyped(name)}" in ${where}. ${names.length > 0 ? `Its servers are: ${names.join(', ')}.` : 'It declares no servers.'}`,
      names.length > 0 ? 'Give one of those names.' : 'Add a "servers" key, as the README shows.',
    );
  }
  const own = servers[name] as ServerObject;
  const build = resolveBuild(root, configuration);
  const { limits } = resolveLimits(['memory', 'cpus', 'processes'], machine, repo, repoSource, { values: own as Partial<Record<LimitKey, unknown>>, label: `servers.${showName(name)}` }, where);
  const dockerOptions = dockerOptionsOf('server', configuration, { key: `servers.${showName(name)}`, options: own.dockerOptions }, machine, lineOptions);
  const portless = portlessNetwork(dockerOptions);
  if (portless !== undefined) {
    // The machine's network wins over the entry's, and the command line's over both.
    const forOneStart = `athanor serve ${showName(name)} --docker-option --network=bridge`;
    const next = lineOptions.some(isNetwork) ? `Give a network with a port instead: ${forOneStart}.`
      : machine.values.dockerOptions?.some(isNetwork) ? `Give another for one start: ${forOneStart}. Or change "dockerOptions" in ${machine.file}.`
      : `Set "dockerOptions": ["--network=bridge"] on servers.${showName(name)} in ${where}, or give it for one start: ${forOneStart}.`;
    throw new AthanorError(`The Docker option --network=${showName(portless)} would break the server: Docker publishes no port on that network, so nothing could reach the server.`, next);
  }
  return {
    build,
    dockerOptions,
    dockerfileAsSet: shownDockerfile(repo.dockerfile),
    argv: own.argv,
    port: own.port,
    writable: own.writable ?? [],
    limits: limits as ServerConfig['limits'],
    docker: { allowPlainTcp: machine.values.allowPlainTcp === true, allowRemoteDocker: machine.values.allowRemoteDocker === true, machineFile: machine.file },
    names: Object.keys(servers),
  };
}

// Everything a run needs. The machine configuration is read first, on its
// own, because the run limit comes from it before the repo is found.
export function resolveRunConfig(root: string, machine: MachineConfig, request: RunRequest = {}, configuration: Configuration = loadConfiguration(root)): RunConfig {
  const { source: repoSource, values: repo, place: where } = configuration;
  const machineSource: Source = { kind: 'machine', file: machine.file };
  // Where a message tells the user to change a value: the file it came from,
  // or the repo configuration for a default.
  const placeOf = (source: Source): string => (source.kind === 'machine' ? `the machine configuration file ${source.file}` : where);

  const build = resolveBuild(root, configuration);

  const commandName = request.name ?? 'test';
  // Own keys only, so a name such as "constructor" is not found on the prototype.
  const entry = request.command === undefined && Object.hasOwn(repo.commands, commandName) ? repo.commands[commandName] : undefined;
  if (request.command === undefined && entry === undefined) {
    if (request.extraNames?.length) throw new AthanorError(oneNameLead(showTyped(commandName), request.extraNames.map(showTyped)), 'To run a command of your own, put it after -- with no name before it: athanor run -- <command>.');
    if (repo.servers !== undefined && Object.hasOwn(repo.servers, commandName)) {
      throw new AthanorError(`"${showName(commandName)}" in ${where} is a server, not a command.`, `Start it with athanor serve ${showName(commandName)}.`);
    }
    throw new AthanorError(`There is no command named "${showTyped(commandName)}" in ${where}. Its commands are: ${Object.keys(repo.commands).map(showName).join(', ')}.`, `Give one of those names, or add the command to ${where}.`);
  }
  const own: CommandObject | undefined = entry !== undefined && !Array.isArray(entry) ? entry : undefined;
  const argv = request.command ?? (Array.isArray(entry) ? entry : own!.argv);

  const args = request.args ?? [];
  if (args.length > 0 && request.command !== undefined) {
    throw new AthanorError('Arguments go with a command name, not with a command given whole.', 'Put the arguments after the name: athanor run <name> -- <arguments>.');
  }
  // The name as every message below shows it, and the caller's extra words too.
  const shownName = showName(commandName);
  const optIn = `Set "args": true on commands.${shownName} in ${where} (the command then needs the object form, with "argv"), or give the whole command after -- with no name: athanor run -- <command>.`;
  if (request.extraNames?.length) {
    const extra = request.extraNames.map(showTyped);
    const lead = oneNameLead(shownName, extra);
    throw new AthanorError(lead, own?.args === true
      ? `To pass arguments to "${shownName}", put them after --, such as athanor run ${shownName} -- ${extra.join(' ')}.`
      : optIn);
  }
  if (args.length > 0 && own?.args !== true) {
    throw new AthanorError(`The command "${shownName}" does not take arguments.`, optIn);
  }
  const command = [...argv, ...args];

  // The base: the flag's, else the named command's key (ADR 0032).
  let base: RunConfig['base'];
  if (request.base !== undefined) {
    const problem = baseNameProblem(request.base);
    if (problem) {
      throw new AthanorError(`--base "${showName(request.base)}" is not a ref name athanor takes: ${problem}.`, 'Name a branch, a remote-tracking branch or a tag, such as origin/main.');
    }
    base = { name: request.base, fromKey: false, label: `--base "${showName(request.base)}"` };
  } else if (own?.base !== undefined) {
    base = { name: own.base, fromKey: true, label: `commands.${shownName}.base "${showName(own.base)}" in ${where}` };
  }

  const { limits, picked } = resolveLimits(['memory', 'cpus', 'timeoutMinutes', 'processes'], machine, repo, repoSource, own === undefined ? undefined : { values: own, label: `commands.${shownName}` }, where) as { limits: Limits; picked: Record<LimitKey, Picked> };

  const dockerOptions = dockerOptionsOf('run', configuration, { key: `commands.${shownName}`, options: own?.dockerOptions }, machine, request.dockerOptions);

  return {
    build,
    dockerfileAsSet: shownDockerfile(repo.dockerfile),
    command,
    dockerOptions,
    limits,
    timeLimitSeconds: limits.timeoutMinutes * 60,
    outputs: own?.outputs ?? [],
    maxOutputBytes: (machine.values.maxOutputMegabytes ?? DEFAULTS.maxOutputMegabytes) * 1024 * 1024,
    docker: { allowPlainTcp: machine.values.allowPlainTcp === true, allowRemoteDocker: machine.values.allowRemoteDocker === true, machineFile: machine.file },
    from: {
      memory: picked.memory.source,
      cpus: picked.cpus.source,
      timeoutMinutes: picked.timeoutMinutes.source,
      processes: picked.processes.source,
      allowPlainTcp: machine.values.allowPlainTcp !== undefined ? machineSource : { kind: 'default' },
      allowRemoteDocker: machine.values.allowRemoteDocker !== undefined ? machineSource : { kind: 'default' },
    },
    ...(base !== undefined ? { base } : {}),
  };
}
