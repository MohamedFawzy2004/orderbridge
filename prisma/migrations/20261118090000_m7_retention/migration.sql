-- M7 slice 5: retention (NFR-011, DR-021) and customer anonymization (FR-054).
-- Defaults (docs/02 NFR-011): raw webhook payloads 30 days, import files 90 days, session records
-- 30 days after expiry or revocation, audit events 24 months. The worker's daily `retention` sweep
-- applies them; nothing else may.

-- 1. Raw webhook payloads are redacted, never deleted: the row keeps its hash, dedup key, status,
--    timing and order link, so duplicate detection and the inbox history still work.
ALTER TABLE "webhook_inbox" ADD COLUMN "payload_redacted_at" TIMESTAMPTZ(6);
ALTER TABLE "webhook_inbox" ADD CONSTRAINT "webhook_inbox_redaction_chk" CHECK (
  "payload_redacted_at" IS NULL
  OR ("payload_json" = '{"redacted": true}'::jsonb AND "status" <> 'RECEIVED'));

-- The guard (M6) still refuses every change to the delivery facts. The one exception: a processed
-- row's payload may be replaced, once, by the redaction marker, and that cannot be undone.
CREATE OR REPLACE FUNCTION "ob_guard_webhook_inbox"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inbox rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."payload_redacted_at" IS NOT NULL
     AND NEW."payload_redacted_at" IS DISTINCT FROM OLD."payload_redacted_at" THEN
    RAISE EXCEPTION 'inbox redaction is permanent' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."payload_json" <> OLD."payload_json"
     AND NOT (OLD."payload_redacted_at" IS NULL AND NEW."payload_redacted_at" IS NOT NULL
              AND OLD."status" <> 'RECEIVED'
              AND NEW."payload_json" = '{"redacted": true}'::jsonb) THEN
    RAISE EXCEPTION 'inbox facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."payload_sha256" <> OLD."payload_sha256"
     OR NEW."dedup_key" <> OLD."dedup_key" OR NEW."topic" <> OLD."topic" OR NEW."channel" <> OLD."channel"
     OR NEW."integration_id" <> OLD."integration_id" OR NEW."workspace_id" <> OLD."workspace_id"
     OR NEW."received_at" <> OLD."received_at"
     OR NEW."resource_id" IS DISTINCT FROM OLD."resource_id"
     OR NEW."resource_modified_at" IS DISTINCT FROM OLD."resource_modified_at"
     OR NEW."signature_key" IS DISTINCT FROM OLD."signature_key" THEN
    RAISE EXCEPTION 'inbox facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 2. Import files: the bytes are emptied (the name, size, SHA-256, counts and row diagnostics stay).
--    Only a batch that is finished (committed or discarded) can be purged.
ALTER TABLE "import_batches" ADD COLUMN "file_purged_at" TIMESTAMPTZ(6);
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_purge_chk" CHECK (
  "file_purged_at" IS NULL
  OR (octet_length("file_bytes") = 0 AND "status" IN ('COMMITTED', 'DISCARDED')));

-- 3. Sessions. The worker role has no access to `sessions` (M7 slice 1), so it calls this function,
--    which runs with the owner's rights and can only delete what the fixed rule allows.
CREATE FUNCTION "ob_purge_expired_sessions"() RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone AS (
    DELETE FROM "sessions"
     WHERE "expires_at" < now() - interval '30 days'
        OR "revoked_at" < now() - interval '30 days'
    RETURNING 1)
  SELECT count(*)::integer FROM gone;
$$;

-- 4. Audit events. The append-only trigger now lets a DELETE through only for a row older than
--    24 months. No role has DELETE on the table except its owner, so the only path for the worker
--    is this function.
CREATE OR REPLACE FUNCTION "ob_reject_audit_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."occurred_at" < now() - interval '24 months' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'P0001';
END;
$$;

CREATE FUNCTION "ob_purge_old_audit_events"() RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone AS (
    DELETE FROM "audit_events" WHERE "occurred_at" < now() - interval '24 months' RETURNING 1)
  SELECT count(*)::integer FROM gone;
$$;

REVOKE ALL ON FUNCTION "ob_purge_expired_sessions"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "ob_purge_old_audit_events"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "ob_purge_expired_sessions"() TO ob_worker;
GRANT EXECUTE ON FUNCTION "ob_purge_old_audit_events"() TO ob_worker;
