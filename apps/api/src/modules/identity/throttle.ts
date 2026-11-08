/**
 * Per-account login throttling with exponential lock-out (SEC-003). Per-IP limits are applied by the
 * `auth` rate limiter. Keys are pseudonymized emails, so a lock applies equally to existing and
 * non-existing accounts and reveals nothing about account existence.
 *
 * Limitation (recorded in the M1 report): state is in process memory. A restart clears it and
 * several API instances would not share it. Moving it to PostgreSQL is planned before any
 * multi-instance deployment (M7).
 */
interface Entry {
  failures: number;
  lockLevel: number;
  lockedUntil: number;
  lastFailureAt: number;
}

/**
 * Concurrency: the password check is slow (Argon2id), so many attempts for one account can be in
 * flight before the first failure is recorded. `begin` therefore reserves a slot and counts attempts
 * still in flight as if they had failed. Once failures plus in-flight attempts reach the limit,
 * further attempts are refused until those finish. Call `end` when the attempt finishes, whatever
 * its outcome.
 */
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, number>();

  constructor(
    private readonly failuresBeforeLock: number,
    private readonly baseLockSeconds: number,
    private readonly resetAfterMs = 60 * 60 * 1000,
  ) {}

  /** Seconds remaining on an active lock, or 0. */
  lockedFor(key: string, now: number): number {
    const entry = this.entries.get(key);
    if (!entry || entry.lockedUntil <= now) return 0;
    return Math.ceil((entry.lockedUntil - now) / 1000);
  }

  /**
   * Starts an attempt. Returns 0 when a slot is reserved (call `end` afterwards), otherwise the
   * seconds to wait: the remaining lock, or 1 while earlier attempts are still being checked.
   */
  begin(key: string, now: number): number {
    const locked = this.lockedFor(key, now);
    if (locked > 0) return locked;
    const entry = this.entries.get(key);
    const failures = entry && now - entry.lastFailureAt <= this.resetAfterMs ? entry.failures : 0;
    const pending = this.inFlight.get(key) ?? 0;
    if (failures + pending >= this.failuresBeforeLock) return 1;
    this.inFlight.set(key, pending + 1);
    return 0;
  }

  /** Releases the slot reserved by `begin`. */
  end(key: string): void {
    const pending = (this.inFlight.get(key) ?? 0) - 1;
    if (pending > 0) this.inFlight.set(key, pending);
    else this.inFlight.delete(key);
  }

  /** Records a failure; returns the new lock duration in seconds when this failure starts a lock. */
  recordFailure(key: string, now: number): number {
    let entry = this.entries.get(key);
    if (!entry || now - entry.lastFailureAt > this.resetAfterMs) {
      entry = { failures: 0, lockLevel: 0, lockedUntil: 0, lastFailureAt: now };
    }
    entry.failures += 1;
    entry.lastFailureAt = now;
    let started = 0;
    if (entry.failures >= this.failuresBeforeLock) {
      started = this.baseLockSeconds * 2 ** entry.lockLevel;
      entry.lockedUntil = now + started * 1000;
      entry.lockLevel = Math.min(entry.lockLevel + 1, 10);
      entry.failures = 0;
    }
    this.entries.set(key, entry);
    if (this.entries.size > 50_000) this.prune(now);
    return started;
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil < now && now - entry.lastFailureAt > this.resetAfterMs)
        this.entries.delete(key);
    }
  }
}
