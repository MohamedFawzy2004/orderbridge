-- DB-06 for system proposals (DR-052 h): an adjustment the system created has no creator, so the
-- person who submitted it for review is the one who may not approve it. The API refuses this too
-- (adjustments.ts); the database now refuses it as well. NULL creator and NULL submitter still
-- pass, because there is nobody to compare against.
ALTER TABLE "cod_adjustments"
  DROP CONSTRAINT "cod_adjustments_sod_check",
  ADD CONSTRAINT "cod_adjustments_sod_check" CHECK (
    "approved_by_user_id" IS NULL
    OR "approved_by_user_id" <> COALESCE("created_by_user_id", "submitted_by_user_id")
    OR COALESCE("created_by_user_id", "submitted_by_user_id") IS NULL
  );
