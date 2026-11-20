-- M7 slice 9 (R-023, SEC-003, SEC-004): throttle and rate-limit state moves from process memory to
-- PostgreSQL, so a restart does not clear a lock-out and several API instances share one count.

-- 1. Wrong-password and wrong-MFA-code throttle. One row per (scope, key); the key is a keyed hash
--    of the email (login) or the user id (mfa), never the email itself. Rows are deleted on success
--    and by the daily retention sweep once idle.
CREATE TABLE "auth_throttle" (
  "scope"            TEXT         NOT NULL,
  "key"              TEXT         NOT NULL,
  "failures"         INTEGER      NOT NULL DEFAULT 0,
  "lock_level"       INTEGER      NOT NULL DEFAULT 0,
  "locked_until"     TIMESTAMPTZ(6),
  "last_failure_at"  TIMESTAMPTZ(6),
  -- Attempts being checked right now. A crashed process cannot leave them reserved for ever: the
  -- count is ignored once `in_flight_until` has passed.
  "in_flight"        INTEGER      NOT NULL DEFAULT 0,
  "in_flight_until"  TIMESTAMPTZ(6),
  "updated_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "auth_throttle_pkey" PRIMARY KEY ("scope", "key"),
  CONSTRAINT "auth_throttle_scope_chk" CHECK ("scope" IN ('login', 'mfa')),
  CONSTRAINT "auth_throttle_counts_chk" CHECK (
    "failures" >= 0 AND "lock_level" BETWEEN 0 AND 10 AND "in_flight" >= 0)
);

-- 2. Fixed-window request counters for the credential, reveal and export limiters.
CREATE TABLE "rate_limit_counters" (
  "key"       TEXT           NOT NULL,
  "hits"      INTEGER        NOT NULL,
  "reset_at"  TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "rate_limit_counters_hits_chk" CHECK ("hits" >= 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON "auth_throttle", "rate_limit_counters" TO ob_app;

-- 3. Retention: the worker role has no access to these tables; it calls this function, which can
--    only delete idle rows (no lock, no attempt in flight, no failure in the last 24 hours).
CREATE FUNCTION "ob_purge_idle_throttle"() RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone_throttle AS (
    DELETE FROM "auth_throttle"
     WHERE ("locked_until" IS NULL OR "locked_until" < now())
       AND ("in_flight_until" IS NULL OR "in_flight_until" < now())
       AND ("last_failure_at" IS NULL OR "last_failure_at" < now() - interval '24 hours')
    RETURNING 1),
  gone_counters AS (
    DELETE FROM "rate_limit_counters" WHERE "reset_at" < now() - interval '1 hour' RETURNING 1)
  SELECT ((SELECT count(*) FROM gone_throttle) + (SELECT count(*) FROM gone_counters))::integer;
$$;
REVOKE ALL ON FUNCTION "ob_purge_idle_throttle"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "ob_purge_idle_throttle"() TO ob_worker;
