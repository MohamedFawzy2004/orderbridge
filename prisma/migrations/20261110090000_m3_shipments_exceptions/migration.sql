-- M3: shipments, carrier events, exceptions, business calendar, SLA, jobs
-- (docs/06 §4.3, §4.6; docs/milestones/M3_PLAN.md; DR-010, DR-020, DR-037…DR-044).
--
-- Safety review (docs/06 §7):
-- * Creates new types, tables, indexes, triggers and grants only. No existing column, row or
--   constraint is changed or dropped. Prisma's diff proposed dropping M1/M2 raw-SQL foreign keys
--   ("invitations_accepted_by_fkey", "notes_revision_fkey"); those statements were removed by hand.
-- * Existing tables touched: a new partial index on "outbox_events" and a column-level UPDATE grant
--   on "outbox_events"."published_at" (relay). New foreign keys take brief SHARE ROW EXCLUSIVE locks
--   on "workspaces", "orders", "import_batches" and "users". No table rewrite, no backfill.
-- * Expected duration: well under a second on the M2 fixture (measured in the upgrade check,
--   docs/milestones/M3_REPORT.md).
-- * Rollback: forward-fix. Before merchant data exists, the new tables can be dropped in reverse
--   dependency order without affecting M1/M2 tables.

-- CreateEnum
CREATE TYPE "shipment_status" AS ENUM ('CREATED', 'READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERY_FAILED', 'DELIVERED', 'RETURN_INITIATED', 'RETURN_IN_TRANSIT', 'RETURNED', 'LOST', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "carrier_adapter_mode" AS ENUM ('CSV', 'SIMULATED');

-- CreateEnum
CREATE TYPE "shipment_event_source" AS ENUM ('CSV', 'ADAPTER', 'MANUAL', 'REEVALUATION');

-- CreateEnum
CREATE TYPE "exception_status" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "exception_severity" AS ENUM ('S1', 'S2', 'S3', 'S4');

-- CreateEnum
CREATE TYPE "exception_category" AS ENUM ('LOGISTICS', 'DATA', 'COMMERCIAL', 'RETURNS', 'COD', 'INTEGRATION');

-- CreateEnum
CREATE TYPE "job_status" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD', 'QUARANTINED');

-- CreateTable
CREATE TABLE "carrier_accounts" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "carrier_code" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "adapter_mode" "carrier_adapter_mode" NOT NULL,
    "status_mapping_version" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "carrier_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_mappings" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "raw_code" TEXT NOT NULL,
    "normalized_status" "shipment_status" NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "tracking_number" TEXT NOT NULL,
    "tracking_number_normalized" TEXT NOT NULL,
    "status" "shipment_status" NOT NULL,
    "last_applied_event_id" UUID,
    "last_applied_sequence" BIGINT,
    "last_applied_occurred_at" TIMESTAMPTZ(6),
    "last_applied_received_at" TIMESTAMPTZ(6),
    "last_event_at" TIMESTAMPTZ(6),
    "last_progress_at" TIMESTAMPTZ(6) NOT NULL,
    "delivery_attempts" INTEGER NOT NULL DEFAULT 0,
    "lost_declared_by_merchant" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "carrier_account_id" UUID NOT NULL,
    "provider_event_key" TEXT,
    "fingerprint" TEXT NOT NULL,
    "raw_status" TEXT NOT NULL,
    "normalized_status" "shipment_status" NOT NULL,
    "mapping_version" INTEGER,
    "provider_sequence" BIGINT,
    "provider_occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "provider_occurred_raw" TEXT NOT NULL,
    "assumed_timezone" TEXT,
    "location" TEXT,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" "shipment_event_source" NOT NULL,
    "import_batch_id" UUID,
    "import_row_no" INTEGER,
    "reevaluates_event_id" UUID,
    "applied" BOOLEAN NOT NULL,
    "not_applied_reason" TEXT,
    "from_status" "shipment_status" NOT NULL,
    "to_status" "shipment_status" NOT NULL,
    "note" TEXT,
    "actor_user_id" UUID,
    "request_id" TEXT,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_number_counters" (
    "workspace_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "exception_number_counters_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "exceptions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "exception_number" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "category" "exception_category" NOT NULL,
    "severity" "exception_severity" NOT NULL,
    "status" "exception_status" NOT NULL,
    "incident_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "evidence_json" JSONB NOT NULL DEFAULT '{}',
    "order_id" UUID,
    "shipment_id" UUID,
    "carrier_account_id" UUID,
    "linked_from_exception_id" UUID,
    "assignee_user_id" UUID,
    "sla_due_at" TIMESTAMPTZ(6) NOT NULL,
    "breached_at" TIMESTAMPTZ(6),
    "snoozed_until" TIMESTAMPTZ(6),
    "snooze_reason" TEXT,
    "follow_up_at" TIMESTAMPTZ(6),
    "escalated_at" TIMESTAMPTZ(6),
    "resolution_code" TEXT,
    "first_action_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_actions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "from_status" "exception_status",
    "to_status" "exception_status",
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "note" TEXT,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exception_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_calendars" (
    "workspace_id" UUID NOT NULL,
    "hours_json" JSONB NOT NULL,
    "stuck_after_business_days" INTEGER NOT NULL DEFAULT 3,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_calendars_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "business_holidays" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "holiday_date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_policies" (
    "workspace_id" UUID NOT NULL,
    "severity" "exception_severity" NOT NULL,
    "hours" INTEGER NOT NULL,
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sla_policies_pkey" PRIMARY KEY ("workspace_id","severity")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID,
    "type" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "status" "job_status" NOT NULL DEFAULT 'QUEUED',
    "run_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 8,
    "locked_by" TEXT,
    "lease_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "consumer" TEXT NOT NULL,
    "event_id" UUID NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("consumer","event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "carrier_accounts_workspace_id_id_key" ON "carrier_accounts"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "carrier_accounts_workspace_id_display_name_key" ON "carrier_accounts"("workspace_id", "display_name");

-- CreateIndex
CREATE INDEX "status_mappings_workspace_id_carrier_account_id_version_idx" ON "status_mappings"("workspace_id", "carrier_account_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "status_mappings_carrier_account_id_version_raw_code_key" ON "status_mappings"("carrier_account_id", "version", "raw_code");

-- CreateIndex
CREATE INDEX "shipments_workspace_id_order_id_idx" ON "shipments"("workspace_id", "order_id");

-- CreateIndex
CREATE INDEX "shipments_workspace_id_status_last_progress_at_idx" ON "shipments"("workspace_id", "status", "last_progress_at");

-- CreateIndex
CREATE INDEX "shipments_workspace_id_created_at_id_idx" ON "shipments"("workspace_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "shipments_workspace_id_tracking_number_normalized_idx" ON "shipments"("workspace_id", "tracking_number_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_workspace_id_id_key" ON "shipments"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "shipment_events_workspace_id_shipment_id_provider_occurred__idx" ON "shipment_events"("workspace_id", "shipment_id", "provider_occurred_at", "received_at");

-- CreateIndex
CREATE INDEX "shipment_events_workspace_id_import_batch_id_idx" ON "shipment_events"("workspace_id", "import_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_events_workspace_id_id_key" ON "shipment_events"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_events_workspace_id_carrier_account_id_fingerprint_key" ON "shipment_events"("workspace_id", "carrier_account_id", "fingerprint");

-- CreateIndex
CREATE INDEX "exceptions_workspace_id_order_id_idx" ON "exceptions"("workspace_id", "order_id");

-- CreateIndex
CREATE INDEX "exceptions_workspace_id_shipment_id_idx" ON "exceptions"("workspace_id", "shipment_id");

-- CreateIndex
CREATE INDEX "exceptions_workspace_id_assignee_user_id_status_idx" ON "exceptions"("workspace_id", "assignee_user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "exceptions_workspace_id_id_key" ON "exceptions"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exceptions_workspace_id_exception_number_key" ON "exceptions"("workspace_id", "exception_number");

-- CreateIndex
CREATE INDEX "exception_actions_workspace_id_exception_id_occurred_at_idx" ON "exception_actions"("workspace_id", "exception_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "business_holidays_workspace_id_holiday_date_key" ON "business_holidays"("workspace_id", "holiday_date");

-- CreateIndex
CREATE INDEX "jobs_status_run_at_idx" ON "jobs"("status", "run_at");

-- CreateIndex
CREATE INDEX "jobs_workspace_id_created_at_idx" ON "jobs"("workspace_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "carrier_accounts" ADD CONSTRAINT "carrier_accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_mappings" ADD CONSTRAINT "status_mappings_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_workspace_id_shipment_id_fkey" FOREIGN KEY ("workspace_id", "shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_workspace_id_import_batch_id_fkey" FOREIGN KEY ("workspace_id", "import_batch_id") REFERENCES "import_batches"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_number_counters" ADD CONSTRAINT "exception_number_counters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_workspace_id_shipment_id_fkey" FOREIGN KEY ("workspace_id", "shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_workspace_id_carrier_account_id_fkey" FOREIGN KEY ("workspace_id", "carrier_account_id") REFERENCES "carrier_accounts"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_actions" ADD CONSTRAINT "exception_actions_workspace_id_exception_id_fkey" FOREIGN KEY ("workspace_id", "exception_id") REFERENCES "exceptions"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_holidays" ADD CONSTRAINT "business_holidays_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (outside the Prisma model: the assignee is a user; membership is checked by the service)
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_linked_from_fkey" FOREIGN KEY ("workspace_id", "linked_from_exception_id") REFERENCES "exceptions"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_reevaluates_fkey" FOREIGN KEY ("workspace_id", "reevaluates_event_id") REFERENCES "shipment_events"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================================
-- Raw SQL that Prisma cannot express (ADR-0006)
-- ===========================================================================================

-- Carrier accounts (DR-010): no LIVE mode exists in the enum; generic CSV accounts are CSV only.
ALTER TABLE "carrier_accounts" ADD CONSTRAINT "carrier_accounts_code_mode_chk" CHECK (
  ("carrier_code" = 'GENERIC_CSV' AND "adapter_mode" = 'CSV')
  OR ("carrier_code" = 'BOSTA' AND "adapter_mode" IN ('CSV', 'SIMULATED')));
ALTER TABLE "carrier_accounts" ADD CONSTRAINT "carrier_accounts_name_chk" CHECK (
  char_length("display_name") BETWEEN 1 AND 80 AND "display_name" = btrim("display_name") AND "display_name" !~ '[[:cntrl:]]');
ALTER TABLE "carrier_accounts" ADD CONSTRAINT "carrier_accounts_counters_chk" CHECK (
  "status_mapping_version" >= 0 AND "version" > 0);

-- Status mappings (FR-020): an UNKNOWN target would be meaningless; codes are stored normalized.
ALTER TABLE "status_mappings" ADD CONSTRAINT "status_mappings_target_chk" CHECK ("normalized_status" <> 'UNKNOWN');
ALTER TABLE "status_mappings" ADD CONSTRAINT "status_mappings_code_chk" CHECK (
  char_length("raw_code") BETWEEN 1 AND 64 AND "raw_code" = upper(btrim("raw_code")) AND "raw_code" !~ '[[:cntrl:]]');
ALTER TABLE "status_mappings" ADD CONSTRAINT "status_mappings_version_chk" CHECK ("version" >= 1);

-- Shipments (FR-018, DB-02)
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tracking_chk" CHECK (
  char_length("tracking_number") BETWEEN 1 AND 64 AND "tracking_number" !~ '[[:cntrl:]]'
  AND "tracking_number_normalized" ~ '^[A-Z0-9._/]{1,64}$');
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_counters_chk" CHECK ("delivery_attempts" >= 0 AND "version" > 0);
CREATE UNIQUE INDEX "shipments_tracking_active_uq" ON "shipments" ("workspace_id", "carrier_account_id", "tracking_number_normalized")
  WHERE "status" <> 'CANCELLED';

-- A shipment's identity never changes, and terminal states are final (docs/02 §6.2 illegal list).
CREATE FUNCTION "ob_guard_shipment"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."order_id" IS DISTINCT FROM OLD."order_id"
     OR NEW."carrier_account_id" IS DISTINCT FROM OLD."carrier_account_id"
     OR NEW."tracking_number" IS DISTINCT FROM OLD."tracking_number"
     OR NEW."tracking_number_normalized" IS DISTINCT FROM OLD."tracking_number_normalized"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'SHIPMENT_IDENTITY_IMMUTABLE: shipment identity columns cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" IN ('CANCELLED', 'RETURNED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'SHIPMENT_TERMINAL: % is a final shipment status', OLD."status" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "shipments_guard" BEFORE UPDATE ON "shipments"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_shipment"();

-- Shipment events (FR-019, FR-021): immutable, deduplicated per carrier account.
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_applied_chk" CHECK (
  ("applied" AND "not_applied_reason" IS NULL)
  OR (NOT "applied" AND "not_applied_reason" IN ('UNMAPPED', 'OUT_OF_ORDER', 'ILLEGAL_TRANSITION')));
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_unknown_chk" CHECK (
  "normalized_status" <> 'UNKNOWN' OR "not_applied_reason" = 'UNMAPPED');
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_text_chk" CHECK (
  char_length("raw_status") BETWEEN 1 AND 64 AND "raw_status" !~ '[[:cntrl:]]'
  AND char_length("provider_occurred_raw") BETWEEN 1 AND 64
  AND ("provider_event_key" IS NULL OR char_length("provider_event_key") BETWEEN 1 AND 128)
  AND ("location" IS NULL OR char_length("location") <= 120)
  AND ("note" IS NULL OR char_length("note") <= 1000)
  AND "fingerprint" ~ '^[0-9a-f]{64}$');
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_source_chk" CHECK (
  ("source" = 'CSV' AND "import_batch_id" IS NOT NULL AND "import_row_no" >= 1)
  OR ("source" = 'MANUAL' AND "actor_user_id" IS NOT NULL AND "import_batch_id" IS NULL)
  OR ("source" = 'REEVALUATION' AND "reevaluates_event_id" IS NOT NULL)
  OR ("source" = 'ADAPTER' AND "import_batch_id" IS NULL));
CREATE UNIQUE INDEX "shipment_events_provider_key_uq" ON "shipment_events" ("workspace_id", "carrier_account_id", "provider_event_key")
  WHERE "provider_event_key" IS NOT NULL;
CREATE UNIQUE INDEX "shipment_events_reevaluated_once_uq" ON "shipment_events" ("workspace_id", "reevaluates_event_id")
  WHERE "reevaluates_event_id" IS NOT NULL;
CREATE INDEX "shipment_events_unmapped_idx" ON "shipment_events" ("workspace_id", "carrier_account_id", "raw_status")
  WHERE "normalized_status" = 'UNKNOWN';
CREATE TRIGGER "status_mappings_append_only" BEFORE UPDATE OR DELETE ON "status_mappings"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();
CREATE TRIGGER "shipment_events_append_only" BEFORE UPDATE OR DELETE ON "shipment_events"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- Exceptions (docs/02 §6.3, DB-03)
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_type_chk" CHECK ("type" IN (
  'DELIVERY_FAILED', 'STUCK_IN_TRANSIT', 'RETURN_TO_ORIGIN', 'DELIVERY_REVERSED', 'LOST_PARCEL',
  'ORDERING_CONFLICT', 'UNMAPPED_STATUS', 'CANCEL_AFTER_HANDOVER', 'STOREFRONT_CONFLICT',
  'RETURN_OVERDUE', 'COD_DISCREPANCY', 'COD_NOT_REMITTED', 'SYNC_FAILURE', 'MANUAL'));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_resolution_code_chk" CHECK ("resolution_code" IS NULL OR "resolution_code" IN (
  'CUSTOMER_CONTACTED_REDELIVERY', 'RETURNED_TO_STOCK', 'CARRIER_CLAIM_FILED', 'ORDER_CANCELLED',
  'DATA_CORRECTED', 'MAPPING_ADDED', 'PAYMENT_CONFIRMED', 'WRITE_OFF_APPROVED', 'FALSE_POSITIVE',
  'AUTO_CLEARED', 'OTHER'));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_write_off_cod_chk" CHECK (
  "resolution_code" IS DISTINCT FROM 'WRITE_OFF_APPROVED' OR "category" = 'COD');
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_text_chk" CHECK (
  char_length("title") BETWEEN 1 AND 200 AND "title" !~ '[[:cntrl:]]'
  AND char_length("incident_key") BETWEEN 1 AND 200
  AND ("snooze_reason" IS NULL OR char_length("snooze_reason") BETWEEN 1 AND 500)
  AND jsonb_typeof("evidence_json") = 'object');
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_counters_chk" CHECK ("exception_number" > 0 AND "version" > 0);
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_assignee_chk" CHECK (
  ("status" = 'OPEN' AND "assignee_user_id" IS NULL)
  OR ("status" IN ('ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL') AND "assignee_user_id" IS NOT NULL)
  OR "status" IN ('RESOLVED', 'CLOSED'));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_waiting_chk" CHECK (
  "status" <> 'WAITING_EXTERNAL' OR "follow_up_at" IS NOT NULL);
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_resolution_chk" CHECK (
  ("status" IN ('RESOLVED', 'CLOSED')) = ("resolution_code" IS NOT NULL AND "resolved_at" IS NOT NULL));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_closed_chk" CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_snooze_chk" CHECK (
  "snoozed_until" IS NULL OR ("status" IN ('OPEN', 'ASSIGNED') AND "snooze_reason" IS NOT NULL));
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_category_chk" CHECK (
  ("type" IN ('DELIVERY_FAILED', 'STUCK_IN_TRANSIT', 'RETURN_TO_ORIGIN', 'DELIVERY_REVERSED', 'LOST_PARCEL') AND "category" = 'LOGISTICS')
  OR ("type" IN ('ORDERING_CONFLICT', 'UNMAPPED_STATUS') AND "category" = 'DATA')
  OR ("type" IN ('CANCEL_AFTER_HANDOVER', 'STOREFRONT_CONFLICT') AND "category" = 'COMMERCIAL')
  OR ("type" = 'RETURN_OVERDUE' AND "category" = 'RETURNS')
  OR ("type" IN ('COD_DISCREPANCY', 'COD_NOT_REMITTED') AND "category" = 'COD')
  OR ("type" = 'SYNC_FAILURE' AND "category" = 'INTEGRATION')
  OR "type" = 'MANUAL');
CREATE UNIQUE INDEX "exceptions_one_active_per_incident_uq" ON "exceptions" ("workspace_id", "incident_key")
  WHERE "status" NOT IN ('RESOLVED', 'CLOSED');
-- Action Center (docs/06 §6): matches the sort tuple of docs/02 §6.3.3.
CREATE INDEX "exceptions_action_center_idx" ON "exceptions"
  ("workspace_id", ("breached_at" IS NULL), "severity", "sla_due_at", "created_at", "id")
  WHERE "status" NOT IN ('RESOLVED', 'CLOSED');
CREATE INDEX "exceptions_sla_sweep_idx" ON "exceptions" ("sla_due_at")
  WHERE "breached_at" IS NULL AND "status" NOT IN ('RESOLVED', 'CLOSED');

-- Identity is immutable, and a breach stamp is never cleared or moved (FR-027).
CREATE FUNCTION "ob_guard_exception"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."exception_number" IS DISTINCT FROM OLD."exception_number"
     OR NEW."incident_key" IS DISTINCT FROM OLD."incident_key"
     OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."category" IS DISTINCT FROM OLD."category"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'EXCEPTION_IDENTITY_IMMUTABLE: exception identity columns cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."breached_at" IS NOT NULL AND NEW."breached_at" IS DISTINCT FROM OLD."breached_at" THEN
    RAISE EXCEPTION 'EXCEPTION_BREACH_PERMANENT: a breach stamp cannot be cleared' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "exceptions_guard" BEFORE UPDATE ON "exceptions"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_exception"();
CREATE TRIGGER "exception_actions_append_only" BEFORE UPDATE OR DELETE ON "exception_actions"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();
ALTER TABLE "exception_actions" ADD CONSTRAINT "exception_actions_action_chk" CHECK ("action" IN (
  'OPENED', 'ASSIGNED', 'UNASSIGNED', 'STARTED', 'WAITING', 'RESUMED', 'RESOLVED', 'CLOSED',
  'REOPENED', 'SNOOZED', 'UNSNOOZED', 'ESCALATED', 'BREACHED', 'NOTE_ADDED', 'LINKED'));
ALTER TABLE "exception_actions" ADD CONSTRAINT "exception_actions_note_chk" CHECK (
  "note" IS NULL OR char_length("note") BETWEEN 1 AND 4000);
ALTER TABLE "exception_actions" ADD CONSTRAINT "exception_actions_actor_chk" CHECK (
  ("actor_type" = 'USER' AND "actor_user_id" IS NOT NULL) OR ("actor_type" = 'SYSTEM' AND "actor_user_id" IS NULL));
ALTER TABLE "exception_number_counters" ADD CONSTRAINT "exception_number_counters_value_chk" CHECK ("last_value" >= 1000);

-- Business calendar and SLA (DR-020)
ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_hours_chk" CHECK (jsonb_typeof("hours_json") = 'object');
ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_stuck_chk" CHECK ("stuck_after_business_days" BETWEEN 1 AND 30 AND "version" > 0);
ALTER TABLE "business_holidays" ADD CONSTRAINT "business_holidays_name_chk" CHECK (
  char_length("name") BETWEEN 1 AND 80 AND "name" = btrim("name") AND "name" !~ '[[:cntrl:]]');
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_hours_chk" CHECK ("hours" BETWEEN 1 AND 1000);

-- Jobs (ADR-0002)
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_counters_chk" CHECK ("attempts" >= 0 AND "max_attempts" BETWEEN 1 AND 50);
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_type_chk" CHECK ("type" ~ '^[a-z][a-z0-9_.-]{0,63}$');
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_lease_chk" CHECK (("status" = 'RUNNING') = ("lease_until" IS NOT NULL));
CREATE UNIQUE INDEX "jobs_idempotency_uq" ON "jobs" ("type", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE INDEX "jobs_running_lease_idx" ON "jobs" ("lease_until") WHERE "status" = 'RUNNING';
CREATE INDEX "outbox_events_unpublished_idx" ON "outbox_events" ("created_at", "id") WHERE "published_at" IS NULL;
CREATE TRIGGER "processed_events_append_only" BEFORE UPDATE OR DELETE ON "processed_events"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- Least-privilege grants (docs/06 §2; DR-039: the worker uses ob_app in M3).
GRANT SELECT, INSERT, UPDATE ON "carrier_accounts", "shipments", "exceptions", "exception_number_counters",
  "business_calendars", "sla_policies", "jobs" TO ob_app;
GRANT SELECT, INSERT ON "status_mappings", "shipment_events", "exception_actions", "processed_events" TO ob_app;
GRANT SELECT, INSERT, DELETE ON "business_holidays" TO ob_app;
-- The outbox relay marks events published; nothing else on an outbox row can change.
GRANT UPDATE ("published_at") ON "outbox_events" TO ob_app;
GRANT SELECT ON "carrier_accounts", "status_mappings", "shipments", "shipment_events", "exceptions",
  "exception_actions", "exception_number_counters", "business_calendars", "business_holidays",
  "sla_policies", "jobs", "processed_events" TO ob_readonly;
