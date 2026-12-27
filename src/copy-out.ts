// Copy-out (ADR 0023, ADR 0038, ADR 0050): copies a command's outputs from the stopped
// container into a new folder. The container chose every name and byte, so the
// copy refuses rather than repairs: it reads each `docker cp` tar itself, takes
// names as text, creates exclusively, and on any refusal removes what it made.
// The name rules here also check configured paths and escape names in messages.
import { closeSync, copyFileSync, lstatSync, mkdirSync, openSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AthanorError } from './errors.js';
import { firstLine } from './docker.js';
import type { DockerCommand } from './docker.js';
import { start } from './proc.js';

// The caps on one copy, counted across all its outputs. The byte cap is the
// machine configuration's maxOutputMegabytes.
export const MAX_ENTRIES = 100_000;
export const COPY_TIME_MS = 10 * 60 * 1000;
// Docker's error text is kept up to about this much, in bytes.
const MAX_STDERR = 64 * 1024;

// The copy failed: the run ends 125 and keeps the test's own exit.
export class CopyError extends AthanorError {}

// The caller's abort signal ended the copy.
export class CopyInterrupted extends Error {}

// --- Names ---

// C0, DEL and C1 controls, U+2028, U+2029 and Unicode format characters.
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}\p{Cf}]/u;
const CONTROLS = new RegExp(CONTROL, 'gu');

export const hasControl = (text: string): boolean => CONTROL.test(text);

// A name as a message shows it, with each such character as \u{hex}.
export const showName = (name: string): string => name.replace(CONTROLS, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

// A typed word that is no known name, without what follows its "=": after a
// mistyped --docker-option --env NAME=value, that can be a secret.
export const showTyped = (word: string): string => showName(word.includes('=') ? `${word.split('=', 1)[0]}=...` : word);

// One spelling for all names that differ only in case. Lower case alone: upper
// case would also make "ß" and "ss" one name.
const fold = (name: string): string => name.toLowerCase();

// Both cases, since the dotless i is an i only in upper case.
const isGit = (part: string): boolean => part.toLowerCase() === '.git' || part.toUpperCase() === '.GIT';

// Windows takes these for devices, whatever extension follows.
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³]) *(\.|$)/i;

// What is wrong with a relative path with forward slashes, on any platform, or undefined.
function pathProblem(path: string): string | undefined {
  for (const part of path.split('/')) {
    if (part === '') return 'is absolute, or has an empty part';
    if (part === '.' || part === '..') return 'has a "." or ".." part';
    if (isGit(part)) return 'has a .git part';
    if (hasControl(part)) return 'holds a control or format character';
    if (/[\\<>:"|?*]/.test(part)) return 'holds one of \\ < > : " | ? *';
    if (/[. ]$/.test(part)) return 'has a part that ends in a dot or a space';
    if (DEVICE.test(part)) return 'has a part that is a Windows device name';
  }
  return undefined;
}

// Whether two paths are equal, nested or differ only in case.
function clash(a: string, b: string): boolean {
  const [x, y] = [`${fold(a)}/`, `${fold(b)}/`];
  return x.startsWith(y) || y.startsWith(x);
}

// What is wrong with a configured list of paths, worded to follow its key, or undefined.
export function checkOutputs(value: unknown): string | undefined {
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string')) {
    return 'must be a list of paths relative to the work folder, such as ["reports"]';
  }
  for (const [i, path] of value.entries()) {
    const problem = pathProblem(path);
    if (problem) return `must hold plain paths relative to the work folder, but "${showName(path)}" ${problem}`;
    const other = value.slice(0, i).find((p) => clash(p, path));
    if (other !== undefined) return `holds "${showName(other)}" and "${showName(path)}", which are equal, nested or differ only in case`;
  }
  return undefined;
}

// --- The --output folder and the work folder ---

export interface OutputTarget {
  // The full path, which no message shows.
  path: string;
  asTyped: string;
}

// The folder --output names, checked but not made.
export function checkOutputTarget(output: string, cwd: string): OutputTarget {
  const path = resolve(cwd, output);
  const named = `The --output folder "${showName(output)}"`;
  let found = true;
  try {
    // Not followed, so a dangling link counts as there.
    lstatSync(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new AthanorError(`${named} could not be checked (${code}).`, 'Name another folder, one under your user profile for example.');
    found = false;
  }
  if (found) throw new AthanorError(`${named} already exists, and athanor copies only into a folder it makes.`, 'Name a folder that does not exist yet, or remove that one.');
  let parent: string | undefined;
  try {
    parent = realpathSync.native(dirname(path));
    if (!statSync(parent).isDirectory()) parent = undefined;
  } catch {
    // Missing, or not readable.
  }
  if (parent === undefined) throw new AthanorError(`${named} has no parent folder to be made in.`, 'Make the parent folder first, or name a folder in one that exists.');
  if ([basename(path), ...parent.split(sep)].some(isGit)) {
    throw new AthanorError(`${named} is named .git or lies inside a .git folder.`, 'Name a folder outside .git.');
  }
  return { path, asTyped: output };
}

// The work folder, from the work lines the boot script printed before its marker.
export function workFolder(lines: string[]): string {
  const [work] = lines;
  if (work === undefined || lines.length > 1 || !work.startsWith('/') || hasControl(work)) {
    throw new CopyError(`the container printed ${lines.length === 1 ? 'a work line that is not one' : `${lines.length} work lines`}, and athanor needs exactly one work line with a plain absolute path.`, 'Make sure the image\'s ENTRYPOINT prints no athanor-work line and HOME is a plain absolute path, then run again.');
  }
  return work;
}

// --- What the copy makes on the host ---

const RENAME = 'Change the names the command writes, or declare outputs without them, then run again.';

// A file system error without its message, which holds the full path.
function diskError(error: unknown, what: string): unknown {
  const code = (error as NodeJS.ErrnoException).code;
  return code === undefined || error instanceof AthanorError ? error : new CopyError(`${what} could not be written (${code}).`, 'Name a new --output folder on a disk with room that can hold these names, then run again.');
}

// The new folder, and the list of what was made in it.
class Tree {
  readonly #root: string;
  readonly #made: { path: string; remove: (path: string) => void }[] = [];
  // Each name taken, by its folded form.
  readonly #names = new Map<string, { name: string; folder: boolean }>();
  // Counts one entry, or throws at the cap.
  readonly #count: () => void;

  constructor(root: string, count: () => void) {
    this.#root = root;
    this.#count = count;
    mkdirSync(root);
    this.#made.push({ path: root, remove: rmdirSync });
  }

  // Make a folder and its parents, where they are not made yet.
  folder(name: string): void {
    const parts = name.split('/');
    for (let n = 1; n <= parts.length; n++) {
      const each = parts.slice(0, n).join('/');
      const had = this.#names.get(fold(each));
      if (had?.folder && had.name === each) continue;
      const path = this.#take(each, true);
      mkdirSync(path);
      this.#made.push({ path, remove: rmdirSync });
    }
  }

  // Make an empty file, and return it open for writing.
  file(name: string): number {
    if (name.includes('/')) this.folder(name.slice(0, name.lastIndexOf('/')));
    const path = this.#take(name, false);
    const fd = openSync(path, 'wx');
    this.#made.push({ path, remove: unlinkSync });
    return fd;
  }

  // Make a file with the content of one made before.
  copy(from: string, name: string): void {
    closeSync(this.file(name));
    copyFileSync(this.#path(from), this.#path(name));
  }

  // Remove what was made, the last first, so a folder is empty when its turn
  // comes. What stays is tried again, since a scanner can hold a new file for a
  // moment. Returns whether all of it went.
  async remove(): Promise<boolean> {
    let left = this.#made.reverse();
    for (let tries = 1; ; tries++) {
      left = left.filter(({ path, remove }) => {
        try {
          remove(path);
          return false;
        } catch (error) {
          return (error as NodeJS.ErrnoException).code !== 'ENOENT';
        }
      });
      if (left.length === 0 || tries === 4) return left.length === 0;
      await sleep(100);
    }
  }

  #path(name: string): string {
    return join(this.#root, ...name.split('/'));
  }

  #take(name: string, folder: boolean): string {
    const had = this.#names.get(fold(name));
    if (had) throw new CopyError(`the container sent both "${showName(had.name)}" and "${showName(name)}", which can't both be made on every platform.`, RENAME);
    this.#count();
    this.#names.set(fold(name), { name, folder });
    return this.#path(name);
  }
}

// --- The tar stream ---

const BLOCK = 512;
// The most one PAX or GNU name header may hold, since it is kept in memory.
const MAX_RECORDS = 1024 * 1024;
// The longest name an entry may have, in bytes: Linux's own limit on a path.
const MAX_NAME = 4096;

const isZero = (bytes: Buffer): boolean => bytes.every((b) => b === 0);
const padding = (size: number): number => (BLOCK - (size % BLOCK)) % BLOCK;

// A name's text, or undefined when its bytes are not UTF-8.
function utf8(bytes: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

// A header field up to its first NUL.
function field(header: Buffer, at: number, length: number): Buffer {
  const bytes = header.subarray(at, at + length);
  const end = bytes.indexOf(0);
  return end === -1 ? bytes : bytes.subarray(0, end);
}

// A header number in octal, or undefined. A size too big for it comes in a PAX record.
function octal(header: Buffer, at: number, length: number): number | undefined {
  const digits = header.toString('latin1', at, at + length).match(/^ *([0-7]+)[ \0]*$/)?.[1];
  return digits === undefined ? undefined : parseInt(digits, 8);
}

// The sum of a header's bytes, its checksum field read as spaces.
const checksum = (header: Buffer): number => header.reduce((sum, b, i) => sum + (i >= 148 && i < 156 ? 0x20 : b), 0);

// What a PAX or GNU header says about the entry after it.
interface Given {
  path?: Buffer;
  linkpath?: Buffer;
  size?: number;
}

// The paths and size in a PAX header's "<length> <key>=<value>\n" records, or
// undefined when one is malformed. The length counts the whole record.
function paxRecords(body: Buffer): Given | undefined {
  const given: Given = {};
  for (let at = 0; at < body.length;) {
    const from = body.indexOf('=', at) + 1;
    const head = body.toString('latin1', at, from).match(/^([1-9]\d*) (.+)=$/s);
    if (!head) return undefined;
    const end = at + Number(head[1]);
    if (from >= end || end > body.length || body[end - 1] !== 0x0a) return undefined;
    const value = body.subarray(from, end - 1);
    if (head[2] === 'path' || head[2] === 'linkpath') given[head[2]] = value;
    if (head[2] === 'size') {
      given.size = /^\d+$/.test(value.toString('latin1')) ? Number(value) : NaN;
      if (!Number.isSafeInteger(given.size)) return undefined;
    }
    at = end;
  }
  return given;
}

export interface CopyRequest {
  docker: DockerCommand;
  // The run's environment, with the checked Docker context pinned.
  env: NodeJS.ProcessEnv;
  // The container's ID, and its work folder, which the outputs are relative to.
  id: string;
  work: string;
  outputs: string[];
  target: OutputTarget;
  maxBytes: number;
  maxEntries: number;
  timeMs: number;
  signal?: AbortSignal;
  onProgress: (line: string) => void;
}

export interface Copied {
  files: number;
  bytes: number;
  // Links, devices and FIFOs, but for a hard link copied as a file.
  skipped: number;
  // Outputs the container did not have.
  missing: string[];
}

// What a copy has made so far, across its outputs.
interface Copy {
  request: CopyRequest;
  tree: Tree;
  // Counts one entry, or throws at the cap.
  count: () => void;
  copied: Copied;
}

// Reads one output's tar and writes its files. It yields the most bytes it can
// use next and is sent at least one, or none once the stream has ended.
function* readTar(copy: Copy, output: string): Generator<number, void, Buffer> {
  const { request, tree, copied } = copy;
  const shown = `"${showName(output)}"`;
  const broken = (what: string): CopyError => new CopyError(`the tar stream of ${shown} is broken: ${what}.`, 'Run again. If it repeats, check the Docker engine.');

  function* some(most: number): Generator<number, Buffer, Buffer> {
    const bytes = yield most;
    if (bytes.length === 0) throw broken('it is cut short');
    return bytes;
  }
  function* exactly(size: number): Generator<number, Buffer, Buffer> {
    const parts: Buffer[] = [];
    for (let left = size; left > 0; left -= parts.at(-1)!.length) parts.push(yield* some(left));
    return Buffer.concat(parts);
  }

  // The files written from this stream, by the bytes of their name in it, which
  // a hard link gives as its target. The target is only ever looked up here.
  const written = new Map<string, { lands: string; size: number }>();
  let given: Given = {};
  let header = yield* exactly(BLOCK);
  for (; !isZero(header); header = yield* exactly(BLOCK)) {
    if (octal(header, 148, 8) !== checksum(header)) throw broken('a header does not match its checksum');
    if (header.toString('latin1', 257, 262) !== 'ustar') throw broken('a header is not in the ustar format');
    const type = String.fromCharCode(header[156]);
    const ownSize = octal(header, 124, 12);

    if (type === 'x' || type === 'L' || type === 'K') {
      if (ownSize === undefined || ownSize > MAX_RECORDS) throw broken('a header has a bad size');
      const body = yield* exactly(ownSize);
      yield* exactly(padding(ownSize));
      const more = type === 'x' ? paxRecords(body) : { [type === 'L' ? 'path' : 'linkpath']: field(body, 0, body.length) };
      if (!more) throw broken('a PAX record is malformed');
      given = { ...given, ...more };
      continue;
    }

    let size = given.size ?? ownSize;
    if (size === undefined) throw broken('a header has a bad size');
    let path = given.path ?? field(header, 0, 100);
    // Only the POSIX form has a prefix; GNU's keeps other fields there.
    if (!given.path && header[262] === 0 && header[345] !== 0) path = Buffer.concat([field(header, 345, 155), Buffer.from('/'), path]);
    if (path.length > MAX_NAME) throw new CopyError(`a name in ${shown} is longer than ${MAX_NAME} bytes.`, RENAME);
    const target = given.linkpath ?? field(header, 157, 100);
    given = {};
    if (!/[0-6\0]/.test(type)) throw broken(`it holds an entry of the unknown type "${showName(type)}"`);
    if (size !== 0 && /[1-6]/.test(type)) throw broken('an entry that is no file has a size');

    const first = type === '1' ? written.get(target.toString('latin1')) : undefined;
    if (/[12346]/.test(type) && !first) {
      copy.count();
      copied.skipped++;
      if (type === '1') request.onProgress(`skipped the hard link "${showName(path.toString('utf8'))}", because what it links to was not copied as a file. If you need it, have the command write a copy instead of a link.`);
      continue;
    }

    let name = utf8(path);
    if (name === undefined) throw new CopyError(`a name in ${shown} is not UTF-8.`, RENAME);
    if (type === '5') name = name.replace(/\/$/, '');
    const problem = pathProblem(name);
    if (problem) throw new CopyError(`the name "${showName(name)}" in ${shown} ${problem}.`, RENAME);
    // docker cp names entries from the output's last part on; they land under its whole path.
    const top = basename(output);
    if (name !== top && !name.startsWith(`${top}/`)) throw broken(`it holds "${showName(name)}", which is not in that output`);
    const lands = output.slice(0, output.length - top.length) + name;
    if (type === '5') {
      tree.folder(lands);
      continue;
    }

    if (first) size = first.size;
    if (size > request.maxBytes - copied.bytes) {
      throw new CopyError(`the outputs are larger than the ${request.maxBytes / 1024 / 1024} MB a copy may hold.`, 'Declare smaller outputs, or raise maxOutputMegabytes in the machine configuration, then run again.');
    }
    if (first) {
      tree.copy(first.lands, lands);
    } else {
      const fd = tree.file(lands);
      try {
        for (let left = size; left > 0;) {
          const bytes = yield* some(left);
          writeFileSync(fd, bytes);
          left -= bytes.length;
        }
      } finally {
        closeSync(fd);
      }
      yield* exactly(padding(size));
    }
    written.set(path.toString('latin1'), { lands, size });
    copied.files++;
    copied.bytes += size;
  }
  // The end: a second block of zeros, then zeros alone.
  if (Object.keys(given).length > 0) throw broken('it ends where an entry should follow');
  let rest = yield* exactly(BLOCK);
  for (; rest.length > 0; rest = yield BLOCK) {
    if (!isZero(rest)) throw broken('data follows its end');
  }
}

// --- The copy ---

// Copy each output into the new folder. Whatever ends it early (a refusal, the
// time bound, the caller's signal) aborts `stop` with the error to throw.
export async function copyOut(request: CopyRequest): Promise<Copied> {
  const { target, signal, timeMs, onProgress } = request;
  const stop = new AbortController();
  const interrupt = (): void => stop.abort(new CopyInterrupted());
  const timer = setTimeout(() => stop.abort(new CopyError(`the copy took longer than its limit of ${timeMs / 1000} seconds.`, 'Declare smaller outputs, or check the Docker engine, then run again.')), timeMs);
  signal?.addEventListener('abort', interrupt, { once: true });
  if (signal?.aborted) interrupt();
  let entries = 0;
  const count = (): void => {
    if (++entries > request.maxEntries) {
      throw new CopyError(`the outputs hold more than ${request.maxEntries} files, folders and skipped entries.`, 'Declare outputs with fewer files, or have the command pack them into one, then run again.');
    }
  };
  let tree: Tree | undefined;
  try {
    stop.signal.throwIfAborted();
    try {
      tree = new Tree(target.path, count);
    } catch (error) {
      throw diskError(error, `the --output folder "${showName(target.asTyped)}"`);
    }
    const copy: Copy = { request, tree, count, copied: { files: 0, bytes: 0, skipped: 0, missing: [] } };
    for (const output of request.outputs) {
      stop.signal.throwIfAborted();
      await copyOne(copy, output, stop);
    }
    return copy.copied;
  } catch (error) {
    if (tree && !(await tree.remove())) onProgress(`could not remove all of the unfinished copy in ${showName(target.asTyped)}. Remove it yourself.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', interrupt);
  }
}

async function copyOne(copy: Copy, output: string, stop: AbortController): Promise<void> {
  const { request, copied } = copy;
  const reader = readTar(copy, output);
  let most = reader.next().value as number;
  // Runs a step of the copy, and stops the copy when it fails.
  const attempt = (step: () => void): void => {
    try {
      step();
    } catch (error) {
      stop.abort(diskError(error, `the output "${showName(output)}"`));
    }
  };
  let received = false;
  let stderr = Buffer.alloc(0);
  const { child, done } = start([...request.docker, 'cp', `${request.id}:${request.work}/${output}`, '-'], {
    env: request.env,
    capture: false,
    onStderr: (chunk) => { if (stderr.length < MAX_STDERR) stderr = Buffer.concat([stderr, chunk]); },
    // Written as it comes, before the next chunk is read, so nothing piles up.
    onStdout: (chunk) => attempt(() => {
      if (stop.signal.aborted) return;
      received = true;
      for (let left = chunk; left.length > 0;) {
        const bytes = left.subarray(0, most);
        left = left.subarray(most);
        most = reader.next(bytes).value as number;
      }
    }),
  });
  // A stopped copy does not wait for docker to end or to close its output, which
  // a program it started can hold open; nor does this process, once it is let go.
  const stopped = new Promise<null>((resolve) => stop.signal.addEventListener('abort', () => {
    child.kill('SIGKILL');
    child.unref();
    child.stdout.destroy();
    child.stderr.destroy();
    resolve(null);
  }, { once: true }));
  try {
    const ended = await Promise.race([done, stopped]);
    if (ended?.code === 0) attempt(() => { reader.next(Buffer.alloc(0)); });
    stop.signal.throwIfAborted();
    if (!ended || ended.code === 0) return;
    const text = stderr.toString('utf8') + ended.stderr;
    if (received || !/could not find the file|no such container:path/i.test(text)) {
      throw new CopyError(`docker cp of "${showName(output)}" failed: ${firstLine(text) || `exit ${ended.code}`}.`, 'Check that Docker is running, then run again.');
    }
    copied.missing.push(output);
    request.onProgress(`the output "${showName(output)}" is not in the container, so nothing was copied for it. Check the path in "outputs".`);
  } finally {
    // Closes the file a stopped copy was writing.
    reader.return();
  }
}
