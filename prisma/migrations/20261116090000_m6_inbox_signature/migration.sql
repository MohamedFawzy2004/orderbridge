-- M6 review (CLAUDE.md §6 "signature-verification metadata"): which webhook secret verified a
-- delivery. CURRENT or PREVIOUS (inside the rotation grace window); NULL for backfill rows, which
-- are authenticated by the REST call, not a signature. Additive; set once, then immutable.
ALTER TABLE "webhook_inbox" ADD COLUMN "signature_key" TEXT;

ALTER TABLE "webhook_inbox"
  ADD CONSTRAINT "webhook_inbox_signature_key_chk" CHECK (
    ("channel" = 'WEBHOOK' AND "signature_key" IN ('CURRENT', 'PREVIOUS'))
    OR ("channel" = 'BACKFILL' AND "signature_key" IS NULL)
  );

CREATE OR REPLACE FUNCTION "ob_guard_webhook_inbox"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inbox rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."payload_json" <> OLD."payload_json" OR NEW."payload_sha256" <> OLD."payload_sha256"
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
