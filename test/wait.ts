// Waits for what a test checks, never for a time (ATH-36). A test that sleeps,
// reads a stopwatch or sets a short deadline passes or fails on how busy the
// runner is. Each wait here gives up only after WAIT_LIMIT_MS, a hang guard far
// past any pass, and then says what it waited for.
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';

export const WAIT_LIMIT_MS = 90_000;
const POLL_MS = 20;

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
