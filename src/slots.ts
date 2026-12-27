// Run slots, held by the OS lock the probe selected (ADR 0004, 0037): a named
// pipe on Windows, an abstract socket on Linux, a loopback TCP port on macOS.
// The OS frees it when the holder's process ends, even after a hard kill.
import { createHash } from 'node:crypto';
import net from 'node:net';
import { AthanorError } from './errors.js';

// What a holder tells whoever asks; `slot` and `limit` are added when it holds.
// A run slot's holder adds `run`, its run file's id (docs/spec/04-claims-machine.md), and nothing else.
export type HolderInfo = { pid: number; started: number; repo: string; [key: string]: unknown };

export type HolderAnswer = HolderInfo & { slot: number; limit: number; run?: string };

export type Slot = { slot: number; release: () => Promise<void> };

// Slot n's state: not held, held with no usable answer, or held with one.
export type Asked = { held: false } | { held: true; answer?: HolderAnswer };

// A lock is a run slot, a server lock (issue 35), or the once-a-day prune lock
// (ATH-50): the same OS lock under a different name, so none blocks another.
export type Kind = 'slot' | 'server' | 'prune';

// The most run slots, and the most server locks, athanor holds on macOS, where
// each is a port (ADR 0037).
export const MAC_MOST_LOCKS = 64;
// The highest lock number with a port: one above the most held, so the check
// for a caller with a higher limit can still ask.
const LAST_LOCK_WITH_PORT = MAC_MOST_LOCKS + 1;

// The loopback port of lock n on macOS, or null above the last number. athanor's
// own locks have fixed ports; any other prefix (tests only) gets one from a hash.
export function lockPort(prefix: string, kind: Kind, n: number): number | null {
  if (n > LAST_LOCK_WITH_PORT) return null;
  if (prefix === 'athanor') return (kind === 'slot' ? 47300 : kind === 'server' ? 47400 : 47500) + n;
  return 20000 + (createHash('sha256').update(`${prefix}-${kind}-${n}`).digest().readUInt32BE(0) % 27000);
}

// Where a lock listens: a pipe or socket name, or on macOS a loopback port.
export type LockAddress = string | { host: '127.0.0.1'; port: number };

// Null only on macOS, for a lock number athanor never holds there.
export function lockPath(prefix: string, slot: number, kind: Kind = 'slot', platform: NodeJS.Platform = process.platform): LockAddress | null {
  if (platform === 'darwin') {
    const port = lockPort(prefix, kind, slot);
    return port === null ? null : { host: '127.0.0.1', port };
  }
  const name = `${prefix}-${kind}-${slot}`;
  return platform === 'win32' ? `\\\\.\\pipe\\${name}` : `\0${name}`;
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const onAbort = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

// Try to hold one lock. Resolves to a net.Server, or null when it is held. The
// answer is built when someone asks, from `info` as it is then, so a holder can
// add to it once it knows more (a server's port).
function tryHold(prefix: string, slot: number, info: Record<string, unknown>, kind: Kind = 'slot'): Promise<net.Server | null> {
  return new Promise((resolve, reject) => {
    const address = lockPath(prefix, slot, kind);
    // Never listen with no address: Node would pick a free port and call it held.
    if (address === null) return resolve(null);
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.end(JSON.stringify({ [kind]: slot, ...info }) + '\n');
    });
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(null);
      else if (typeof address === 'string') reject(error);
      else {
        const what = kind === 'slot' ? 'run slot' : kind === 'server' ? 'server lock' : 'prune lock';
        reject(new AthanorError(`athanor could not listen on ${address.host}:${address.port} for ${what} ${slot} (${error.code}). Something on this Mac, such as a sandbox, refuses local ports.`, 'Allow local ports in that sandbox, or run athanor outside it.'));
      }
    });
    server.listen(address, () => resolve(server));
  });
}

// Wait for one of slots 1..limit. Resolves to { slot, release } or null if
// aborted. `mayTake` is asked before each round: false leaves every slot alone
// that round, so an earlier waiter takes the next free one (docs/spec/04-claims-machine.md).
// `onWait` is called once, after the first round that found no slot; `onRound`
// after every such round, about once a second.
export async function acquire({ prefix, limit, info, signal, onWait, onRound, mayTake }: {
  prefix: string;
  limit: number;
  info: HolderInfo;
  signal?: AbortSignal;
  onWait?: () => void;
  onRound?: () => void;
  mayTake?: () => boolean;
}): Promise<Slot | null> {
  let told = false;
  while (!signal?.aborted) {
    for (let slot = 1; slot <= limit && (mayTake?.() ?? true); slot++) {
      const server = await tryHold(prefix, slot, { ...info, limit });
      if (server) {
        server.unref();
        return { slot, release: () => new Promise<void>((r) => server.close(() => r())) };
      }
    }
    if (!told) {
      onWait?.();
      told = true;
    }
    onRound?.();
    await sleep(1000, signal);
  }
  return null;
}

// A server lock held, with the answer its holder gives (issue 35). `update`
// adds fields to the answer, such as the port once it is known.
export type ServerLock = { server: number; update: (extra: Record<string, unknown>) => void; release: () => Promise<void> };

export type ServerInfo = HolderInfo & { name: string };

// Try to hold server lock n, once, without waiting. Null when it is held.
export async function tryServerLock(prefix: string, n: number, limit: number, info: ServerInfo): Promise<ServerLock | null> {
  const answer: Record<string, unknown> = { ...info, limit };
  const server = await tryHold(prefix, n, answer, 'server');
  if (!server) return null;
  server.unref();
  return {
    server: n,
    update: (extra) => { Object.assign(answer, extra); },
    release: () => new Promise<void>((r) => server.close(() => r())),
  };
}

// Try to hold the once-a-day clean-up lock, once, without waiting. Null when
// another run holds it. Answers {"prune":1} only: no paths, repos or pids.
export async function tryPruneLock(prefix: string): Promise<(() => Promise<void>) | null> {
  const server = await tryHold(prefix, 1, {}, 'prune');
  if (!server) return null;
  server.unref();
  return () => new Promise<void>((r) => server.close(() => r()));
}

const isHolderAnswer = (v: any): v is HolderAnswer =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Number.isInteger(v.slot) && Number.isInteger(v.pid) && Number.isFinite(new Date(v.started).getTime()) && typeof v.started === 'number' &&
  typeof v.repo === 'string' && Number.isInteger(v.limit) &&
  (v.run === undefined || (typeof v.run === 'string' && /^[0-9a-f]{16}$/.test(v.run)));

// Ask slot n's holder. Resolves to { held: false }, { held: true }, or
// { held: true, answer } when it answered with one well-formed JSON line.
export function ask(prefix: string, slot: number, timeoutMs = 1000): Promise<Asked> {
  return askLock(prefix, slot, 'slot', isHolderAnswer, timeoutMs);
}

// `sweep` is true while a starting serve holds the lock only to clear its leftover container.
export type ServerAnswer = HolderInfo & { server: number; limit: number; name: string; port?: number; sweep?: boolean };
export type AskedServer = { held: false } | { held: true; answer?: ServerAnswer };

const isServerAnswer = (v: any): v is ServerAnswer =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Number.isInteger(v.server) && Number.isInteger(v.pid) && typeof v.started === 'number' && Number.isFinite(new Date(v.started).getTime()) &&
  typeof v.repo === 'string' && typeof v.name === 'string' && Number.isInteger(v.limit) &&
  (v.port === undefined || (Number.isInteger(v.port) && v.port >= 1 && v.port <= 65535)) &&
  (v.sweep === undefined || typeof v.sweep === 'boolean');

// Ask server lock n's holder, as ask does for a slot.
export function askServer(prefix: string, n: number, timeoutMs = 1000): Promise<AskedServer> {
  return askLock(prefix, n, 'server', isServerAnswer, timeoutMs);
}

function askLock<A>(prefix: string, slot: number, kind: Kind, valid: (v: unknown) => v is A, timeoutMs: number): Promise<{ held: false } | { held: true; answer?: A }> {
  return new Promise((resolve) => {
    const address = lockPath(prefix, slot, kind);
    // A number with no address, or no usable port, is held by nobody. A server
    // number comes from a container label, so it can be anything.
    if (address === null || (typeof address !== 'string' && !(Number.isInteger(address.port) && address.port >= 1 && address.port <= 65535))) {
      return resolve({ held: false });
    }
    // Two calls because net.connect's types take a path or a port object, not either.
    const socket = typeof address === 'string' ? net.connect(address) : net.connect(address);
    let data = '';
    let connected = false;
    const done = (value: { held: false } | { held: true; answer?: A }) => { clearTimeout(timer); socket.destroy(); resolve(value); };
    const timer = setTimeout(() => done({ held: connected }), timeoutMs);
    socket.on('connect', () => { connected = true; });
    socket.on('data', (chunk) => {
      data += chunk;
      if (data.length > 4096) done({ held: true });
    });
    socket.on('error', () => done({ held: connected }));
    socket.on('end', () => {
      const lines = data.split('\n').filter((l) => l !== '');
      let answer: unknown;
      if (lines.length === 1) {
        try {
          answer = JSON.parse(lines[0]!);
        } catch {
          answer = undefined;
        }
      }
      done(valid(answer) ? { held: true, answer } : { held: true });
    });
  });
}
