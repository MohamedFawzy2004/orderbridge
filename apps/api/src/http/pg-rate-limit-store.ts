import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import type { Db } from '../infra/db.js';

/**
 * Fixed-window hit counters in PostgreSQL (M7, R-023, SEC-004): the credential, reveal and export
 * limits hold across restarts and are shared by every API instance. One atomic upsert per request,
 * so it is used only on those low-volume routes; the per-IP and per-user budgets on every request
 * stay in process memory (a per-instance limit, recorded in the risk register).
 *
 * A database error fails the request (express-rate-limit's default): a limiter that cannot count
 * does not let requests through uncounted.
 */
export class PgRateLimitStore implements Store {
  readonly localKeys = false;
  private windowMs = 60_000;

  constructor(
    private readonly db: Db,
    readonly prefix: string,
  ) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const now = new Date();
    const reset = new Date(now.getTime() + this.windowMs);
    const [row] = await this.db.$queryRaw<{ hits: number; reset_at: Date }[]>`
      INSERT INTO "rate_limit_counters" ("key", "hits", "reset_at")
      VALUES (${this.prefix + key}, 1, ${reset})
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE WHEN "rate_limit_counters"."reset_at" <= ${now}
                      THEN 1 ELSE "rate_limit_counters"."hits" + 1 END,
        "reset_at" = CASE WHEN "rate_limit_counters"."reset_at" <= ${now}
                          THEN ${reset} ELSE "rate_limit_counters"."reset_at" END
      RETURNING "hits", "reset_at"`;
    return { totalHits: row?.hits ?? 1, resetTime: row?.reset_at ?? reset };
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const [row] = await this.db.$queryRaw<{ hits: number; reset_at: Date }[]>`
      SELECT "hits", "reset_at" FROM "rate_limit_counters"
       WHERE "key" = ${this.prefix + key} AND "reset_at" > ${new Date()}`;
    return row ? { totalHits: row.hits, resetTime: row.reset_at } : undefined;
  }

  async decrement(key: string): Promise<void> {
    await this.db.$executeRaw`
      UPDATE "rate_limit_counters" SET "hits" = GREATEST("hits" - 1, 0)
       WHERE "key" = ${this.prefix + key}`;
  }

  async resetKey(key: string): Promise<void> {
    await this.db.$executeRaw`DELETE FROM "rate_limit_counters" WHERE "key" = ${this.prefix + key}`;
  }
}
