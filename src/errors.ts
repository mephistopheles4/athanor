// athanor's own failure: bad configuration, a failed build, Docker unreachable,
// a broken image contract, a failed snapshot or a bad environment value.
// The CLI turns it into exit 125, and prints `next` on a NEXT: line after the
// message: what to do instead. `next` is required, so a refusal with no way
// out fails the type check.
export class AthanorError extends Error {
  readonly next: string;
  constructor(message: string, next: string) {
    super(message);
    this.name = 'AthanorError';
    this.next = next;
  }
}

// The caller's abort signal ended the work: a run ends interrupted, a serve stopped.
export class Interrupted extends Error {}

// busy: no run slot came free within the caller's most minutes to wait (docs/spec/04-claims-machine.md).
export const EXIT = Object.freeze({ setup: 125, timeout: 124, interrupted: 130, memory: 137, busy: 75 });
