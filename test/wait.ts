// Waits for what a test checks, never for a time (ATH-36). A test that sleeps,
// reads a stopwatch or sets a short deadline passes or fails on how busy the
// runner is. Each wait here gives up only after WAIT_LIMIT_MS, a hang guard far
// past any pass, and then says what it waited for.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptions, SpawnSyncReturns } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';

// About six times the slowest whole fast test in ATH-36's baseline (WH6, 15.4 s);
// the slowest single wait in a passing run is well under that.
export const WAIT_LIMIT_MS = 90_000;
const POLL_MS = 20;
// The most a synchronous child process may take before it is ended: about ten
// times the slowest whole test in ATH-36's baseline (WH6, 15.4 s), so it only
// ends a hang. A single git or node call takes far less.
const CHILD_LIMIT_MS = 150_000;

// A synchronous child process, always with shell: false, ended at CHILD_LIMIT_MS.
// One that runs that long fails the test, so a killed child, whose status is null,
// can never pass a check that only asks for a status other than 0.
export function bounded(command: string, args: readonly string[], options: SpawnSyncOptions & { encoding: BufferEncoding }): SpawnSyncReturns<string>;
export function bounded(command: string, args: readonly string[], options?: SpawnSyncOptions): SpawnSyncReturns<string | Buffer>;
export function bounded(command: string, args: readonly string[], options: SpawnSyncOptions = {}): SpawnSyncReturns<string | Buffer> {
  const r = spawnSync(command, args, { ...options, shell: false, timeout: CHILD_LIMIT_MS });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    assert.fail(`${command} ran past ${CHILD_LIMIT_MS / 1000} s and was ended.`);
  }
  return r;
}

// Asks `get` until `ok` holds for its answer, and returns that answer.
export async function until<T>(what: string, get: () => T | Promise<T>, ok: (v: T) => boolean = Boolean): Promise<T> {
  const end = Date.now() + WAIT_LIMIT_MS;
  for (;;) {
    const v = await get();
    if (ok(v)) return v;
    if (Date.now() > end) assert.fail(`waited ${WAIT_LIMIT_MS / 1000} s for ${what}, and the last answer was ${JSON.stringify(v)}`);
    await pause(POLL_MS);
  }
}

// How long a stand-in program, such as the fake Docker, takes over one step, or
// less when the signal stops it, as a killed program stops. For fakes only: a
// test waits with until or comes, and the hygiene test holds that.
export async function pace(ms: number, signal?: AbortSignal): Promise<void> {
  try {
    await pause(ms, undefined, signal ? { signal } : {});
  } catch {
    // Stopped early.
  }
}

// The promise's value, or a failure naming what never came.
export async function comes<T>(what: string, promise: Promise<T>): Promise<T> {
  const stop = new AbortController();
  try {
    return await Promise.race([
      promise,
      pause(WAIT_LIMIT_MS, undefined, { signal: stop.signal }).then(
        () => assert.fail(`waited ${WAIT_LIMIT_MS / 1000} s for ${what}`),
        // Stopped once the promise settled; the race is over.
        (): never => undefined as never,
      ),
    ]);
  } finally {
    stop.abort();
  }
}
