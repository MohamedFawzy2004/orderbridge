/**
 * Per-account login throttling with exponential lock-out (SEC-003). Per-IP limits are applied by the
 * `auth` rate limiter. Keys are pseudonymized emails, so a lock applies equally to existing and
 * non-existing accounts and reveals nothing about account existence.
 *
 * The rules live in the pure functions below. `LoginThrottle` keeps the state in memory (unit tests);
 * the API uses `PgAttemptThrottle` (throttle-store.ts), which keeps the same state in PostgreSQL so
 * a restart does not clear a lock and several instances share it (M7, R-023).
 */
export interface ThrottleEntry {
  failures: number;
  lockLevel: number;
  /** Epoch ms; 0 when not locked. */
  lockedUntil: number;
  /** Epoch ms; 0 when no failure was recorded. */
  lastFailureAt: number;
  /** Attempts being checked right now. */
  inFlight: number;
  /** Epoch ms after which `inFlight` is ignored (a crashed process cannot hold slots for ever). */
  inFlightUntil: number;
}

export interface ThrottleRules {
  failuresBeforeLock: number;
  baseLockSeconds: number;
  /** Failures older than this no longer count. */
  resetAfterMs: number;
  /** How long a reserved slot is held when its attempt never reports back. */
  leaseMs: number;
}

export const emptyEntry = (): ThrottleEntry => ({
  failures: 0,
  lockLevel: 0,
  lockedUntil: 0,
  lastFailureAt: 0,
  inFlight: 0,
  inFlightUntil: 0,
});

/** Seconds remaining on an active lock, or 0. */
export function lockSecondsLeft(entry: ThrottleEntry, now: number): number {
  return entry.lockedUntil > now ? Math.ceil((entry.lockedUntil - now) / 1000) : 0;
}

const liveInFlight = (entry: ThrottleEntry, now: number) =>
  entry.inFlightUntil >= now ? entry.inFlight : 0;

/**
 * Concurrency: the password check is slow (Argon2id), so many attempts for one account can be in
 * flight before the first failure is recorded. An attempt therefore reserves a slot, and attempts
 * still in flight count as if they had failed. Once failures plus in-flight attempts reach the
 * limit, further attempts are refused until those finish.
 *
 * Returns the seconds to wait (the remaining lock, or 1 while earlier attempts are being checked),
 * or 0 with the updated entry when a slot was reserved.
 */
export function beginAttempt(
  rules: ThrottleRules,
  entry: ThrottleEntry,
  now: number,
): { wait: number; entry: ThrottleEntry } {
  const locked = lockSecondsLeft(entry, now);
  if (locked > 0) return { wait: locked, entry };
  const failures = now - entry.lastFailureAt <= rules.resetAfterMs ? entry.failures : 0;
  const pending = liveInFlight(entry, now);
  if (failures + pending >= rules.failuresBeforeLock) return { wait: 1, entry };
  return {
    wait: 0,
    entry: { ...entry, inFlight: pending + 1, inFlightUntil: now + rules.leaseMs },
  };
}

/** Releases one slot reserved by `beginAttempt`. */
export function releaseSlot(entry: ThrottleEntry, now: number): ThrottleEntry {
  const pending = Math.max(liveInFlight(entry, now) - 1, 0);
  return { ...entry, inFlight: pending, inFlightUntil: pending > 0 ? entry.inFlightUntil : 0 };
}

/** Records a failure; `started` is the new lock in seconds when this failure starts one, else 0. */
export function recordFailedAttempt(
  rules: ThrottleRules,
  entry: ThrottleEntry,
  now: number,
): { started: number; entry: ThrottleEntry } {
  const stale = now - entry.lastFailureAt > rules.resetAfterMs;
  const next = stale ? { ...entry, failures: 0, lockLevel: 0, lockedUntil: 0 } : { ...entry };
  next.failures += 1;
  next.lastFailureAt = now;
  let started = 0;
  if (next.failures >= rules.failuresBeforeLock) {
    started = rules.baseLockSeconds * 2 ** next.lockLevel;
    next.lockedUntil = now + started * 1000;
    next.lockLevel = Math.min(next.lockLevel + 1, 10);
    next.failures = 0;
  }
  return { started, entry: next };
}

/** A success clears failures and locks but keeps other attempts' reserved slots. */
export function recordSuccessfulAttempt(entry: ThrottleEntry): ThrottleEntry {
  return { ...emptyEntry(), inFlight: entry.inFlight, inFlightUntil: entry.inFlightUntil };
}

export const isIdle = (entry: ThrottleEntry, now: number) =>
  entry.failures === 0 && entry.lockedUntil <= now && liveInFlight(entry, now) === 0;

/** The shared throttle, as the identity and MFA services use it. */
export interface AttemptThrottle {
  /** 0 when a slot is reserved (call `finish` afterwards, whatever happens), else seconds to wait. */
  begin(key: string, now: Date): Promise<number>;
  /**
   * Records the outcome and frees the slot in one step. `aborted` only frees the slot (the check
   * itself failed, e.g. a database error). Returns the lock in seconds when this failure starts one.
   */
  finish(key: string, outcome: 'success' | 'failure' | 'aborted', now: Date): Promise<number>;
  /** Forgets the key (password reset). */
  clear(key: string): Promise<void>;
}

/** In-memory state, one process only. Kept for unit tests of the rules above. */
export class LoginThrottle {
  private readonly entries = new Map<string, ThrottleEntry>();
  private readonly rules: ThrottleRules;

  constructor(failuresBeforeLock: number, baseLockSeconds: number, resetAfterMs = 60 * 60 * 1000) {
    this.rules = { failuresBeforeLock, baseLockSeconds, resetAfterMs, leaseMs: 60_000 };
  }

  private get(key: string) {
    return this.entries.get(key) ?? emptyEntry();
  }

  lockedFor(key: string, now: number): number {
    return lockSecondsLeft(this.get(key), now);
  }

  begin(key: string, now: number): number {
    const { wait, entry } = beginAttempt(this.rules, this.get(key), now);
    if (wait === 0) this.entries.set(key, entry);
    return wait;
  }

  /** Releases the slot reserved by `begin` (no lease in one process: the caller always ends). */
  end(key: string): void {
    const entry = this.get(key);
    const inFlight = Math.max(entry.inFlight - 1, 0);
    const next = { ...entry, inFlight, inFlightUntil: inFlight > 0 ? entry.inFlightUntil : 0 };
    if (next.failures === 0 && next.lockedUntil === 0 && inFlight === 0) this.entries.delete(key);
    else this.entries.set(key, next);
  }

  recordFailure(key: string, now: number): number {
    const { started, entry } = recordFailedAttempt(this.rules, this.get(key), now);
    this.entries.set(key, entry);
    return started;
  }

  recordSuccess(key: string): void {
    const entry = recordSuccessfulAttempt(this.get(key));
    if (entry.inFlight > 0) this.entries.set(key, entry);
    else this.entries.delete(key);
  }
}
