-- M5: COD reconciliation
-- (docs/02 §6.5, §7; docs/06 §4.5; docs/milestones/M5_PLAN.md; DR-004, DR-006, DR-052; F-04, F-05, F-29).
--
-- Safety review (docs/06 §7):
-- * Creates new types, tables, indexes, triggers and grants, and adds the value 'COD_STATEMENT' to
--   "import_kind" (ALTER TYPE … ADD VALUE; the new value is not used inside this migration).
-- * No existing table, row, column or constraint is changed or dropped. No backfill. M1–M4
--   migrations are unchanged. Generated with `prisma migrate diff` between the M4 and M5 datamodels,
--   so the hand-written FKs of M1–M4 are untouched.
-- * Rollback: forward-fix. Before merchant data exists, the new tables can be dropped in reverse
--   dependency order; the extra enum value is harmless.

-- CreateEnum
CREATE TYPE "fee_model" AS ENUM ('COLLECT_FULL_DEDUCT_FEES');

-- CreateEnum
CREATE TYPE "cod_review_status" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'FINALIZED', 'CORRECTED_BY_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "cod_matching_status" AS ENUM ('UNMATCHED', 'CANDIDATE', 'NEEDS_REVIEW', 'MATCHED', 'REJECTED');

-- CreateEnum
CREATE TYPE "cod_line_decision" AS ENUM ('ACCEPT_DISCREPANCY', 'MARK_FINAL_SETTLEMENT', 'MANUAL_MATCH', 'REJECT');

-- CreateEnum
CREATE TYPE "cod_allocation_kind" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "cod_adjustment_status" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'FINALIZED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "cod_adjustment_source" AS ENUM ('RETURN_REFUND_DECISION', 'CARRIER_CORRECTION', 'MANUAL');

-- AlterEnum
ALTER TYPE "import_kind" ADD VALUE 'COD_STATEMENT';

-- CreateTable
CREATE TABLE "fee_agreements" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "model" "fee_model" NOT NULL,
    "fixed_fee_minor" BIGINT NOT NULL,
    "percent_fee_bps" INTEGER NOT NULL,
    "failed_delivery_fee_minor" BIGINT,
    "fees_borne_by" TEXT NOT NULL DEFAULT 'MERCHANT',
    "settlement_window_days" INTEGER NOT NULL,
    "effective_from" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "note" TEXT,
    "locked_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_statements" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "statement_number" INTEGER NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "import_batch_id" UUID NOT NULL,
    "statement_ref" TEXT,
    "statement_date" DATE,
    "header_total_minor" BIGINT,
    "lines_total_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "file_sha256" TEXT NOT NULL,
    "corrects_statement_id" UUID,
    "review_status" "cod_review_status" NOT NULL DEFAULT 'DRAFT',
    "line_count" INTEGER NOT NULL,
    "imported_by_user_id" UUID NOT NULL,
    "submitted_by_user_id" UUID,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "finalized_by_user_id" UUID,
    "finalized_at" TIMESTAMPTZ(6),
    "snapshot_sha256" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cod_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_statement_lines" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "statement_line_key" TEXT,
    "row_hash" TEXT NOT NULL,
    "duplicate_of_line_id" UUID,
    "tracking_number" TEXT,
    "tracking_number_normalized" TEXT,
    "collected_minor" BIGINT,
    "fee_minor" BIGINT,
    "adjustment_minor" BIGINT,
    "unconfigured_deduction_minor" BIGINT,
    "net_remitted_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "carrier_final_flag" BOOLEAN NOT NULL DEFAULT false,
    "raw_json" JSONB NOT NULL,
    "matching_status" "cod_matching_status" NOT NULL DEFAULT 'UNMATCHED',
    "reason_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "shipment_id" UUID,
    "fee_agreement_id" UUID,
    "expected_collect_minor" BIGINT,
    "expected_fee_minor" BIGINT,
    "expected_remittance_minor" BIGINT,
    "remaining_before_minor" BIGINT,
    "last_run_id" UUID,
    "decision" "cod_line_decision",
    "decision_reason" TEXT,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "disputed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cod_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "algorithm_version" TEXT NOT NULL,
    "triggered_by_user_id" UUID,
    "summary_json" JSONB NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_allocations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "run_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "kind" "cod_allocation_kind" NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cod_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_adjustments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "adjustment_number" INTEGER NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "original_line_id" UUID,
    "original_statement_id" UUID,
    "return_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "reason_code" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "source" "cod_adjustment_source" NOT NULL,
    "status" "cod_adjustment_status" NOT NULL DEFAULT 'DRAFT',
    "created_by_user_id" UUID,
    "submitted_by_user_id" UUID,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "finalized_by_user_id" UUID,
    "finalized_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cod_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_review_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "statement_id" UUID,
    "adjustment_id" UUID,
    "action" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "comment" TEXT,
    "subject_version" INTEGER NOT NULL,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cod_review_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cod_number_counters" (
    "workspace_id" UUID NOT NULL,
    "last_statement" INTEGER NOT NULL DEFAULT 0,
    "last_adjustment" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cod_number_counters_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateIndex
CREATE INDEX "fee_agreements_workspace_id_carrier_account_id_effective_fr_idx" ON "fee_agreements"("workspace_id", "carrier_account_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "fee_agreements_workspace_id_id_key" ON "fee_agreements"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_agreements_carrier_account_id_version_key" ON "fee_agreements"("carrier_account_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "fee_agreements_carrier_account_id_effective_from_key" ON "fee_agreements"("carrier_account_id", "effective_from");

-- CreateIndex
CREATE INDEX "cod_statements_workspace_id_created_at_id_idx" ON "cod_statements"("workspace_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "cod_statements_workspace_id_review_status_created_at_id_idx" ON "cod_statements"("workspace_id", "review_status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cod_statements_workspace_id_id_key" ON "cod_statements"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cod_statements_workspace_id_statement_number_key" ON "cod_statements"("workspace_id", "statement_number");

-- CreateIndex
CREATE UNIQUE INDEX "cod_statements_workspace_id_import_batch_id_key" ON "cod_statements"("workspace_id", "import_batch_id");

-- CreateIndex
CREATE INDEX "cod_statement_lines_workspace_id_statement_id_matching_stat_idx" ON "cod_statement_lines"("workspace_id", "statement_id", "matching_status", "line_no");

-- CreateIndex
CREATE INDEX "cod_statement_lines_workspace_id_shipment_id_idx" ON "cod_statement_lines"("workspace_id", "shipment_id");

-- CreateIndex
CREATE INDEX "cod_statement_lines_workspace_id_carrier_account_id_row_has_idx" ON "cod_statement_lines"("workspace_id", "carrier_account_id", "row_hash");

-- CreateIndex
CREATE UNIQUE INDEX "cod_statement_lines_workspace_id_id_key" ON "cod_statement_lines"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cod_statement_lines_statement_id_line_no_key" ON "cod_statement_lines"("statement_id", "line_no");

-- CreateIndex
CREATE INDEX "reconciliation_runs_workspace_id_statement_id_started_at_idx" ON "reconciliation_runs"("workspace_id", "statement_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_runs_workspace_id_id_key" ON "reconciliation_runs"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "cod_allocations_workspace_id_shipment_id_idx" ON "cod_allocations"("workspace_id", "shipment_id");

-- CreateIndex
CREATE INDEX "cod_allocations_workspace_id_statement_id_idx" ON "cod_allocations"("workspace_id", "statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "cod_allocations_line_id_shipment_id_key" ON "cod_allocations"("line_id", "shipment_id");

-- CreateIndex
CREATE INDEX "cod_adjustments_workspace_id_shipment_id_idx" ON "cod_adjustments"("workspace_id", "shipment_id");

-- CreateIndex
CREATE INDEX "cod_adjustments_workspace_id_status_created_at_id_idx" ON "cod_adjustments"("workspace_id", "status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cod_adjustments_workspace_id_id_key" ON "cod_adjustments"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cod_adjustments_workspace_id_adjustment_number_key" ON "cod_adjustments"("workspace_id", "adjustment_number");

-- CreateIndex
CREATE INDEX "cod_review_events_workspace_id_statement_id_occurred_at_idx" ON "cod_review_events"("workspace_id", "statement_id", "occurred_at");

-- CreateIndex
CREATE INDEX "cod_review_events_workspace_id_adjustment_id_occurred_at_idx" ON "cod_review_events"("workspace_id", "adjustment_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "fee_agreements" ADD CONSTRAINT "fee_agreements_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_agreements" ADD CONSTRAINT "fee_agreements_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statements" ADD CONSTRAINT "cod_statements_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statements" ADD CONSTRAINT "cod_statements_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statements" ADD CONSTRAINT "cod_statements_workspace_id_import_batch_id_fkey" FOREIGN KEY ("workspace_id", "import_batch_id") REFERENCES "import_batches"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statements" ADD CONSTRAINT "cod_statements_workspace_id_corrects_statement_id_fkey" FOREIGN KEY ("workspace_id", "corrects_statement_id") REFERENCES "cod_statements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statement_lines" ADD CONSTRAINT "cod_statement_lines_workspace_id_statement_id_fkey" FOREIGN KEY ("workspace_id", "statement_id") REFERENCES "cod_statements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statement_lines" ADD CONSTRAINT "cod_statement_lines_workspace_id_shipment_id_fkey" FOREIGN KEY ("workspace_id", "shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_statement_lines" ADD CONSTRAINT "cod_statement_lines_workspace_id_fee_agreement_id_fkey" FOREIGN KEY ("workspace_id", "fee_agreement_id") REFERENCES "fee_agreements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_workspace_id_statement_id_fkey" FOREIGN KEY ("workspace_id", "statement_id") REFERENCES "cod_statements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_allocations" ADD CONSTRAINT "cod_allocations_workspace_id_line_id_fkey" FOREIGN KEY ("workspace_id", "line_id") REFERENCES "cod_statement_lines"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_allocations" ADD CONSTRAINT "cod_allocations_workspace_id_shipment_id_fkey" FOREIGN KEY ("workspace_id", "shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_adjustments" ADD CONSTRAINT "cod_adjustments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_adjustments" ADD CONSTRAINT "cod_adjustments_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_adjustments" ADD CONSTRAINT "cod_adjustments_workspace_id_shipment_id_fkey" FOREIGN KEY ("workspace_id", "shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_adjustments" ADD CONSTRAINT "cod_adjustments_workspace_id_original_line_id_fkey" FOREIGN KEY ("workspace_id", "original_line_id") REFERENCES "cod_statement_lines"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_adjustments" ADD CONSTRAINT "cod_adjustments_workspace_id_original_statement_id_fkey" FOREIGN KEY ("workspace_id", "original_statement_id") REFERENCES "cod_statements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_review_events" ADD CONSTRAINT "cod_review_events_workspace_id_statement_id_fkey" FOREIGN KEY ("workspace_id", "statement_id") REFERENCES "cod_statements"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_review_events" ADD CONSTRAINT "cod_review_events_workspace_id_adjustment_id_fkey" FOREIGN KEY ("workspace_id", "adjustment_id") REFERENCES "cod_adjustments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cod_number_counters" ADD CONSTRAINT "cod_number_counters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- -------------------------------------------------------------------------------------------------
-- Hand-written: checks, partial unique indexes, triggers and grants (ADR-0006)
-- -------------------------------------------------------------------------------------------------

-- Fee agreements (FR-038, DR-052 b): one model, exact integers, EGP only (DB-09), merchant-borne fees.
ALTER TABLE "fee_agreements"
  ADD CONSTRAINT "fee_agreements_amounts_check" CHECK (
    "version" >= 1
    AND "fixed_fee_minor" BETWEEN 0 AND 100000000000
    AND "percent_fee_bps" BETWEEN 0 AND 10000
    AND ("failed_delivery_fee_minor" IS NULL OR "failed_delivery_fee_minor" BETWEEN 0 AND 100000000000)
    AND "settlement_window_days" BETWEEN 1 AND 365
  ),
  ADD CONSTRAINT "fee_agreements_scope_check" CHECK ("currency" = 'EGP' AND "fees_borne_by" = 'MERCHANT'),
  ADD CONSTRAINT "fee_agreements_note_check" CHECK ("note" IS NULL OR length("note") <= 500);

CREATE FUNCTION "ob_guard_fee_agreement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'fee agreements are append-only' USING ERRCODE = 'check_violation';
  END IF;
  -- Only locked_at may change, once, from NULL (a finalized statement used this version).
  IF OLD."locked_at" IS NOT NULL
     OR (to_jsonb(NEW) - 'locked_at') IS DISTINCT FROM (to_jsonb(OLD) - 'locked_at') THEN
    RAISE EXCEPTION 'fee agreement versions are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "fee_agreements_guard" BEFORE UPDATE OR DELETE ON "fee_agreements"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_fee_agreement"();

-- Statements (FR-037, FR-043). DB-06: approver differs from importer. DB-07: final is final.
ALTER TABLE "cod_statements"
  ADD CONSTRAINT "cod_statements_currency_check" CHECK ("currency" = 'EGP'),
  ADD CONSTRAINT "cod_statements_sod_check" CHECK ("approved_by_user_id" IS NULL OR "approved_by_user_id" <> "imported_by_user_id"),
  ADD CONSTRAINT "cod_statements_facts_check" CHECK (
    "line_count" >= 0
    AND ("statement_ref" IS NULL OR length("statement_ref") <= 100)
    AND ("review_status" NOT IN ('APPROVED', 'FINALIZED', 'CORRECTED_BY_ADJUSTMENT') OR ("approved_by_user_id" IS NOT NULL AND "approved_at" IS NOT NULL))
    AND ("review_status" NOT IN ('FINALIZED', 'CORRECTED_BY_ADJUSTMENT') OR ("finalized_at" IS NOT NULL AND "snapshot_sha256" IS NOT NULL))
    AND ("corrects_statement_id" IS NULL OR "corrects_statement_id" <> "id")
  );
-- T-006/T-012: the same file once per carrier account, unless it is declared a correction.
CREATE UNIQUE INDEX "cod_statements_file_once_key" ON "cod_statements"("workspace_id", "carrier_account_id", "file_sha256")
  WHERE "corrects_statement_id" IS NULL;

CREATE FUNCTION "ob_guard_cod_statement"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'committed statements are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."workspace_id" <> OLD."workspace_id" OR NEW."carrier_account_id" <> OLD."carrier_account_id"
     OR NEW."import_batch_id" <> OLD."import_batch_id" OR NEW."statement_number" <> OLD."statement_number"
     OR NEW."imported_by_user_id" <> OLD."imported_by_user_id" OR NEW."file_sha256" <> OLD."file_sha256"
     OR NEW."lines_total_minor" <> OLD."lines_total_minor" OR NEW."line_count" <> OLD."line_count"
     OR NEW."header_total_minor" IS DISTINCT FROM OLD."header_total_minor"
     OR NEW."corrects_statement_id" IS DISTINCT FROM OLD."corrects_statement_id" THEN
    RAISE EXCEPTION 'statement identity and totals are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."review_status" IN ('FINALIZED', 'CORRECTED_BY_ADJUSTMENT') THEN
    -- C5 is the only change after finalization.
    IF NOT (OLD."review_status" = 'FINALIZED' AND NEW."review_status" = 'CORRECTED_BY_ADJUSTMENT'
            AND (to_jsonb(NEW) - ARRAY['review_status', 'version', 'updated_at'])
                = (to_jsonb(OLD) - ARRAY['review_status', 'version', 'updated_at'])) THEN
      RAISE EXCEPTION 'finalized statement is immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cod_statements_guard" BEFORE UPDATE OR DELETE ON "cod_statements"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_cod_statement"();

-- Statement lines (docs/02 §7.1): exact amounts, nullable when absent.
ALTER TABLE "cod_statement_lines"
  ADD CONSTRAINT "cod_statement_lines_facts_check" CHECK (
    "line_no" >= 1
    AND "currency" ~ '^[A-Z]{3}$'
    AND ("statement_line_key" IS NULL OR length("statement_line_key") <= 200)
    AND ("decision_reason" IS NULL OR length("decision_reason") <= 1000)
    AND ("decision" IS NULL OR ("decided_by_user_id" IS NOT NULL AND "decided_at" IS NOT NULL AND "decision_reason" IS NOT NULL))
    AND ("duplicate_of_line_id" IS NULL OR "duplicate_of_line_id" <> "id")
  );
-- DB-13 (T-006): a line key is counted once per carrier account; duplicates are kept but flagged.
CREATE UNIQUE INDEX "cod_statement_lines_line_key_once_key" ON "cod_statement_lines"("workspace_id", "carrier_account_id", "statement_line_key")
  WHERE "statement_line_key" IS NOT NULL AND "duplicate_of_line_id" IS NULL;

CREATE FUNCTION "ob_guard_cod_line"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_status "cod_review_status";
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'statement lines are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['matching_status', 'reason_codes', 'shipment_id', 'fee_agreement_id',
        'expected_collect_minor', 'expected_fee_minor', 'expected_remittance_minor', 'remaining_before_minor',
        'last_run_id', 'decision', 'decision_reason', 'decided_by_user_id', 'decided_at', 'disputed_at',
        'version', 'updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['matching_status', 'reason_codes', 'shipment_id', 'fee_agreement_id',
        'expected_collect_minor', 'expected_fee_minor', 'expected_remittance_minor', 'remaining_before_minor',
        'last_run_id', 'decision', 'decision_reason', 'decided_by_user_id', 'decided_at', 'disputed_at',
        'version', 'updated_at']) THEN
    RAISE EXCEPTION 'statement line facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  SELECT "review_status" INTO parent_status FROM "cod_statements" WHERE "id" = NEW."statement_id";
  IF parent_status IN ('APPROVED', 'FINALIZED', 'CORRECTED_BY_ADJUSTMENT')
     AND (to_jsonb(NEW) - ARRAY['disputed_at', 'version', 'updated_at'])
         IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['disputed_at', 'version', 'updated_at']) THEN
    -- T-018: only the dispute flag (F-29) may change once the statement is approved.
    RAISE EXCEPTION 'lines of an approved statement are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cod_statement_lines_guard" BEFORE UPDATE OR DELETE ON "cod_statement_lines"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_cod_line"();

-- Allocations (DB-05, DB-07, DR-052 d): only while the statement is DRAFT; never above the line.
ALTER TABLE "cod_allocations"
  ADD CONSTRAINT "cod_allocations_amount_check" CHECK ("amount_minor" <> 0 AND "currency" = 'EGP');

CREATE FUNCTION "ob_guard_cod_allocation"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line_row RECORD;
  parent_status "cod_review_status";
  total BIGINT;
  row_ref RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'allocations are never edited' USING ERRCODE = 'check_violation';
  END IF;
  row_ref := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT "review_status" INTO parent_status FROM "cod_statements" WHERE "id" = row_ref."statement_id";
  IF parent_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'allocations change only while the statement is DRAFT' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT "statement_id", "net_remitted_minor", "duplicate_of_line_id", "matching_status"
    INTO line_row FROM "cod_statement_lines" WHERE "id" = NEW."line_id" FOR UPDATE;
  IF line_row."statement_id" <> NEW."statement_id" THEN
    RAISE EXCEPTION 'allocation statement does not match its line' USING ERRCODE = 'check_violation';
  END IF;
  IF line_row."duplicate_of_line_id" IS NOT NULL OR line_row."matching_status" = 'REJECTED' THEN
    RAISE EXCEPTION 'a duplicate or rejected line cannot be allocated' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM("amount_minor"), 0) + NEW."amount_minor" INTO total
    FROM "cod_allocations" WHERE "line_id" = NEW."line_id";
  IF sign(NEW."amount_minor") <> sign(line_row."net_remitted_minor")
     OR abs(total) > abs(line_row."net_remitted_minor") THEN
    RAISE EXCEPTION 'allocations exceed the line amount' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cod_allocations_guard" BEFORE INSERT OR UPDATE OR DELETE ON "cod_allocations"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_cod_allocation"();

-- Adjustments (FR-042, DB-06): compensating only; approver differs from creator.
ALTER TABLE "cod_adjustments"
  ADD CONSTRAINT "cod_adjustments_amount_check" CHECK ("amount_minor" <> 0 AND "currency" = 'EGP'),
  ADD CONSTRAINT "cod_adjustments_sod_check" CHECK (
    "approved_by_user_id" IS NULL OR "created_by_user_id" IS NULL OR "approved_by_user_id" <> "created_by_user_id"),
  ADD CONSTRAINT "cod_adjustments_facts_check" CHECK (
    length("reason_code") BETWEEN 1 AND 50 AND length("note") BETWEEN 1 AND 1000
    AND ("status" NOT IN ('APPROVED', 'FINALIZED') OR ("approved_by_user_id" IS NOT NULL AND "approved_at" IS NOT NULL))
    AND ("status" <> 'FINALIZED' OR "finalized_at" IS NOT NULL)
  );
-- One live proposal per return refund decision (consumer idempotency, DR-052 h).
CREATE UNIQUE INDEX "cod_adjustments_return_once_key" ON "cod_adjustments"("workspace_id", "return_id")
  WHERE "return_id" IS NOT NULL AND "status" <> 'DISCARDED';

CREATE FUNCTION "ob_guard_cod_adjustment"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'adjustments are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('FINALIZED', 'DISCARDED') THEN
    RAISE EXCEPTION 'finalized or discarded adjustment is immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."amount_minor" <> OLD."amount_minor" OR NEW."shipment_id" <> OLD."shipment_id"
     OR NEW."source" <> OLD."source" OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
     OR NEW."adjustment_number" <> OLD."adjustment_number" OR NEW."workspace_id" <> OLD."workspace_id" THEN
    RAISE EXCEPTION 'adjustment facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "cod_adjustments_guard" BEFORE UPDATE OR DELETE ON "cod_adjustments"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_cod_adjustment"();

-- Runs and review history are append-only (DB-08).
ALTER TABLE "cod_review_events"
  ADD CONSTRAINT "cod_review_events_subject_check" CHECK (("statement_id" IS NULL) <> ("adjustment_id" IS NULL));
CREATE TRIGGER "reconciliation_runs_append_only" BEFORE UPDATE OR DELETE ON "reconciliation_runs"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();
CREATE TRIGGER "cod_review_events_append_only" BEFORE UPDATE OR DELETE ON "cod_review_events"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- Grants: the runtime role never deletes financial rows (allocations only while DRAFT, trigger-checked).
GRANT SELECT, INSERT, UPDATE ON "fee_agreements", "cod_statements", "cod_statement_lines", "cod_adjustments", "cod_number_counters" TO ob_app;
GRANT SELECT, INSERT, DELETE ON "cod_allocations" TO ob_app;
GRANT SELECT, INSERT ON "reconciliation_runs", "cod_review_events" TO ob_app;
GRANT SELECT ON "fee_agreements", "cod_statements", "cod_statement_lines", "reconciliation_runs", "cod_allocations",
  "cod_adjustments", "cod_review_events", "cod_number_counters" TO ob_readonly;
