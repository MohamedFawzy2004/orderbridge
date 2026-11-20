import type { Config } from '../../config.js';
import type { Db } from '../../infra/db.js';
import {
  type AttemptThrottle,
  type ThrottleEntry,
  type ThrottleRules,
  beginAttempt,
  emptyEntry,
  isIdle,
  recordFailedAttempt,
  recordSuccessfulAttempt,
  releaseSlot,
} from './throttle.js';

interface Row {
  failures: number;
  lock_level: number;
  locked_until: Date | null;
  last_failure_at: Date | null;
  in_flight: number;
  in_flight_until: Date | null;
}

/** SEC-003 rules from configuration (failures within an hour; a slot is held 60 s at most). */
export function throttleRules(deps: { config: Pick<Config, 'rateLimits'> }): ThrottleRules {
  return {
    failuresBeforeLock: deps.config.rateLimits.loginFailuresBeforeLock,
    baseLockSeconds: deps.config.rateLimits.loginLockBaseSeconds,
    resetAfterMs: 60 * 60 * 1000,
    leaseMs: 60_000,
  };
}

const ms = (d: Date | null) => d?.getTime() ?? 0;
const at = (n: number) => (n > 0 ? new Date(n) : null);

function toEntry(row: Row | undefined): ThrottleEntry {
  if (!row) return emptyEntry();
  return {
    failures: row.failures,
    lockLevel: row.lock_level,
    lockedUntil: ms(row.locked_until),
    lastFailureAt: ms(row.last_failure_at),
    inFlight: row.in_flight,
    inFlightUntil: ms(row.in_flight_until),
  };
}

/**
 * The throttle state in PostgreSQL (M7, R-023): every API instance reads and writes the same row,
 * under a row lock, so concurrent attempts for one key are serialized across instances and a restart
 * keeps active locks. Each call is one short transaction; the slow password check runs outside it.
 */
export class PgAttemptThrottle implements AttemptThrottle {
  constructor(
    private readonly db: Db,
    private readonly scope: 'login' | 'mfa',
    private readonly rules: ThrottleRules,
  ) {}

  private async update(
    key: string,
    now: Date,
    change: (entry: ThrottleEntry) => { entry: ThrottleEntry; result: number },
  ): Promise<number> {
    const { scope } = this;
    return this.db.$transaction(async (tx) => {
      // The row must exist to be locked: two first attempts for a new key would otherwise not see
      // each other's reservation.
      await tx.$executeRaw`
        INSERT INTO "auth_throttle" ("scope", "key") VALUES (${scope}, ${key})
        ON CONFLICT ("scope", "key") DO NOTHING`;
      const [row] = await tx.$queryRaw<Row[]>`
        SELECT "failures", "lock_level", "locked_until", "last_failure_at", "in_flight",
               "in_flight_until"
          FROM "auth_throttle" WHERE "scope" = ${scope} AND "key" = ${key} FOR UPDATE`;
      const { entry, result } = change(toEntry(row));
      if (isIdle(entry, now.getTime())) {
        await tx.$executeRaw`
          DELETE FROM "auth_throttle" WHERE "scope" = ${scope} AND "key" = ${key}`;
      } else {
        await tx.$executeRaw`
          UPDATE "auth_throttle"
             SET "failures" = ${entry.failures}, "lock_level" = ${entry.lockLevel},
                 "locked_until" = ${at(entry.lockedUntil)}, "last_failure_at" = ${at(entry.lastFailureAt)},
                 "in_flight" = ${entry.inFlight}, "in_flight_until" = ${at(entry.inFlightUntil)},
                 "updated_at" = ${now}
           WHERE "scope" = ${scope} AND "key" = ${key}`;
      }
      return result;
    });
  }

  begin(key: string, now: Date): Promise<number> {
    return this.update(key, now, (current) => {
      const { wait, entry } = beginAttempt(this.rules, current, now.getTime());
      return { entry: wait === 0 ? entry : current, result: wait };
    });
  }

  finish(key: string, outcome: 'success' | 'failure' | 'aborted', now: Date): Promise<number> {
    return this.update(key, now, (current) => {
      const t = now.getTime();
      const released = releaseSlot(current, t);
      if (outcome === 'success') return { entry: recordSuccessfulAttempt(released), result: 0 };
      if (outcome === 'aborted') return { entry: released, result: 0 };
      const { started, entry } = recordFailedAttempt(this.rules, released, t);
      return { entry, result: started };
    });
  }

  async clear(key: string): Promise<void> {
    await this.db.$executeRaw`
      DELETE FROM "auth_throttle" WHERE "scope" = ${this.scope} AND "key" = ${key}`;
  }
}
