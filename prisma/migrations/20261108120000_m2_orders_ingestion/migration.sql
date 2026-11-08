-- M2: customers, orders, notes, imports, outbox (docs/06 §4.2, §4.6; docs/milestones/M2_PLAN.md).
--
-- Safety review (docs/06 §7):
-- * Creates new types and tables only. No existing column, row or constraint is changed or dropped.
--   Prisma's diff proposed dropping M1's raw-SQL "invitations_accepted_by_fkey". That statement was
--   removed by hand: the constraint is intentional and lives outside the Prisma model.
-- * Locks: adding the new foreign keys takes a brief SHARE ROW EXCLUSIVE lock on "workspaces".
--   No table rewrite, no backfill.
-- * Rollback: forward-fix. Before any merchant data exists, the new tables can be dropped in
--   reverse dependency order without affecting M1 tables.

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('DRAFT', 'CONFIRMED', 'PROCESSING', 'ON_HOLD', 'FULFILLED', 'CANCEL_REQUESTED', 'CANCELLED', 'CLOSED');

-- CreateEnum
CREATE TYPE "order_source" AS ENUM ('MANUAL', 'CSV', 'WOOCOMMERCE');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('COD', 'PREPAID');

-- CreateEnum
CREATE TYPE "import_kind" AS ENUM ('ORDERS', 'SHIPMENT_EVENTS');

-- CreateEnum
CREATE TYPE "import_status" AS ENUM ('UPLOADED', 'PARSED', 'COMMITTED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "import_commit_mode" AS ENUM ('ALL_OR_NOTHING', 'VALID_ROWS_ONLY');

-- CreateEnum
CREATE TYPE "import_row_outcome" AS ENUM ('VALID', 'INVALID', 'DUPLICATE_IN_FILE', 'ALREADY_EXISTS', 'IMPORTED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "note_target_type" AS ENUM ('ORDER', 'EXCEPTION', 'RETURN', 'COD_LINE');

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "phone_e164" TEXT,
    "phone_raw" TEXT,
    "phone_last4" CHAR(4),
    "address_json" JSONB,
    "anonymized_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_number_counters" (
    "workspace_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "order_number_counters_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "source" "order_source" NOT NULL,
    "integration_id" UUID,
    "external_id" TEXT,
    "customer_id" UUID NOT NULL,
    "status" "order_status" NOT NULL,
    "held_from_status" "order_status",
    "source_status" TEXT,
    "payment_method" "payment_method" NOT NULL,
    "items_subtotal_minor" BIGINT NOT NULL,
    "shipping_charged_to_customer_minor" BIGINT NOT NULL,
    "discount_minor" BIGINT NOT NULL,
    "cod_amount_due_minor" BIGINT NOT NULL,
    "prepaid_amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL,
    "import_batch_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "sku" TEXT,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "discount_allocated_minor" BIGINT NOT NULL DEFAULT 0,
    "delivered_quantity" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "order_status",
    "to_status" "order_status" NOT NULL,
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "source" "order_source" NOT NULL,
    "source_event_id" TEXT,
    "import_batch_id" UUID,
    "request_id" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_revisions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "source" "order_source" NOT NULL,
    "actor_user_id" UUID,
    "payload_hash" TEXT NOT NULL,
    "diff_json" JSONB NOT NULL,
    "request_id" TEXT,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notes" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "target_type" "note_target_type" NOT NULL,
    "target_id" UUID NOT NULL,
    "revision_of_note_id" UUID,
    "body" TEXT NOT NULL,
    "author_user_id" UUID NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "import_kind" NOT NULL,
    "status" "import_status" NOT NULL DEFAULT 'UPLOADED',
    "file_name" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "file_bytes" BYTEA NOT NULL,
    "detected_encoding" TEXT NOT NULL,
    "encoding" TEXT,
    "options_json" JSONB,
    "preview_revision" INTEGER NOT NULL DEFAULT 0,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "valid_count" INTEGER NOT NULL DEFAULT 0,
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "imported_count" INTEGER NOT NULL DEFAULT 0,
    "commit_mode" "import_commit_mode",
    "created_by_user_id" UUID NOT NULL,
    "committed_by_user_id" UUID,
    "committed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_rows" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "preview_revision" INTEGER NOT NULL,
    "row_no" INTEGER NOT NULL,
    "row_hash" TEXT NOT NULL,
    "external_id" TEXT,
    "raw_json" JSONB NOT NULL,
    "errors_json" JSONB NOT NULL DEFAULT '[]',
    "warnings_json" JSONB NOT NULL DEFAULT '[]',
    "outcome" "import_row_outcome" NOT NULL,
    "order_id" UUID,

    CONSTRAINT "import_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "payload_json" JSONB NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customers_workspace_id_phone_e164_idx" ON "customers"("workspace_id", "phone_e164");

-- CreateIndex
CREATE INDEX "customers_workspace_id_phone_last4_idx" ON "customers"("workspace_id", "phone_last4");

-- CreateIndex
CREATE UNIQUE INDEX "customers_workspace_id_id_key" ON "customers"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "orders_workspace_id_placed_at_id_idx" ON "orders"("workspace_id", "placed_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_workspace_id_status_placed_at_id_idx" ON "orders"("workspace_id", "status", "placed_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_workspace_id_updated_at_id_idx" ON "orders"("workspace_id", "updated_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "orders_workspace_id_customer_id_idx" ON "orders"("workspace_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_workspace_id_order_number_key" ON "orders"("workspace_id", "order_number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_workspace_id_id_key" ON "orders"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "order_items_workspace_id_order_id_idx" ON "order_items"("workspace_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_order_id_line_no_key" ON "order_items"("order_id", "line_no");

-- CreateIndex
CREATE INDEX "order_status_history_workspace_id_order_id_occurred_at_idx" ON "order_status_history"("workspace_id", "order_id", "occurred_at");

-- CreateIndex
CREATE INDEX "order_revisions_workspace_id_order_id_received_at_idx" ON "order_revisions"("workspace_id", "order_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_revisions_order_id_revision_no_key" ON "order_revisions"("order_id", "revision_no");

-- CreateIndex
CREATE INDEX "notes_workspace_id_target_type_target_id_created_at_idx" ON "notes"("workspace_id", "target_type", "target_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notes_workspace_id_id_key" ON "notes"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "import_batches_workspace_id_created_at_idx" ON "import_batches"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "import_batches_workspace_id_id_key" ON "import_batches"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "import_rows_workspace_id_batch_id_preview_revision_outcome__idx" ON "import_rows"("workspace_id", "batch_id", "preview_revision", "outcome", "row_no");

-- CreateIndex
CREATE UNIQUE INDEX "import_rows_batch_id_preview_revision_row_no_key" ON "import_rows"("batch_id", "preview_revision", "row_no");

-- CreateIndex
CREATE INDEX "outbox_events_workspace_id_aggregate_type_aggregate_id_idx" ON "outbox_events"("workspace_id", "aggregate_type", "aggregate_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_number_counters" ADD CONSTRAINT "order_number_counters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_workspace_id_customer_id_fkey" FOREIGN KEY ("workspace_id", "customer_id") REFERENCES "customers"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_workspace_id_import_batch_id_fkey" FOREIGN KEY ("workspace_id", "import_batch_id") REFERENCES "import_batches"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_revisions" ADD CONSTRAINT "order_revisions_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_workspace_id_batch_id_fkey" FOREIGN KEY ("workspace_id", "batch_id") REFERENCES "import_batches"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================================
-- Raw SQL that Prisma cannot express (ADR-0006)
-- ===========================================================================================

-- Money and data-shape checks (docs/02 §7.1, docs/06 §4.2, DB-09)
ALTER TABLE "orders" ADD CONSTRAINT "orders_currency_chk" CHECK ("currency" = 'EGP');
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_non_negative_chk" CHECK (
  "items_subtotal_minor" >= 0 AND "shipping_charged_to_customer_minor" >= 0 AND "discount_minor" >= 0
  AND "cod_amount_due_minor" >= 0 AND "prepaid_amount_minor" >= 0);
ALTER TABLE "orders" ADD CONSTRAINT "orders_discount_cap_chk" CHECK (
  "discount_minor" <= "items_subtotal_minor" + "shipping_charged_to_customer_minor");
ALTER TABLE "orders" ADD CONSTRAINT "orders_prepaid_no_cod_chk" CHECK (
  "payment_method" = 'COD' OR "cod_amount_due_minor" = 0);
ALTER TABLE "orders" ADD CONSTRAINT "orders_order_number_chk" CHECK ("order_number" > 0);
ALTER TABLE "orders" ADD CONSTRAINT "orders_version_chk" CHECK ("version" > 0);
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_identity_chk" CHECK (
  ("source" = 'MANUAL' AND "external_id" IS NULL AND "integration_id" IS NULL AND "import_batch_id" IS NULL)
  OR ("source" = 'CSV' AND "external_id" IS NOT NULL AND "integration_id" IS NULL AND "import_batch_id" IS NOT NULL)
  OR ("source" = 'WOOCOMMERCE' AND "external_id" IS NOT NULL AND "integration_id" IS NOT NULL));
ALTER TABLE "orders" ADD CONSTRAINT "orders_external_id_chk" CHECK (
  "external_id" IS NULL OR length("external_id") BETWEEN 1 AND 128);
ALTER TABLE "orders" ADD CONSTRAINT "orders_hold_chk" CHECK (
  ("status" = 'ON_HOLD') = ("held_from_status" IS NOT NULL)
  AND ("held_from_status" IS NULL OR "held_from_status" IN ('CONFIRMED', 'PROCESSING')));
ALTER TABLE "orders" ADD CONSTRAINT "orders_draft_manual_only_chk" CHECK (
  "status" <> 'DRAFT' OR "source" = 'MANUAL');

ALTER TABLE "order_items" ADD CONSTRAINT "order_items_quantity_chk" CHECK ("quantity" BETWEEN 1 AND 100000);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_delivered_chk" CHECK ("delivered_quantity" BETWEEN 0 AND "quantity");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_money_chk" CHECK (
  "unit_price_minor" >= 0 AND "discount_allocated_minor" >= 0);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_text_chk" CHECK (
  length(btrim("name")) BETWEEN 1 AND 200 AND ("sku" IS NULL OR length("sku") BETWEEN 1 AND 64) AND "line_no" >= 1);

ALTER TABLE "customers" ADD CONSTRAINT "customers_display_name_chk" CHECK (length(btrim("display_name")) BETWEEN 1 AND 120);
ALTER TABLE "customers" ADD CONSTRAINT "customers_phone_chk" CHECK (
  ("phone_e164" IS NULL OR "phone_e164" ~ '^\+[1-9][0-9]{6,14}$')
  AND ("phone_last4" IS NULL OR "phone_last4" ~ '^[0-9]{4}$')
  AND ("phone_raw" IS NULL OR length("phone_raw") <= 40));

ALTER TABLE "order_number_counters" ADD CONSTRAINT "order_number_counters_value_chk" CHECK ("last_value" >= 1000);

ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_reason_chk" CHECK (
  "reason" IS NULL OR length("reason") BETWEEN 1 AND 500);
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_actor_chk" CHECK (
  ("actor_type" = 'USER') = ("actor_user_id" IS NOT NULL));

ALTER TABLE "notes" ADD CONSTRAINT "notes_body_chk" CHECK (length(btrim("body")) BETWEEN 1 AND 4000);
ALTER TABLE "notes" ADD CONSTRAINT "notes_revision_fkey" FOREIGN KEY ("workspace_id", "revision_of_note_id")
  REFERENCES "notes" ("workspace_id", "id") ON DELETE RESTRICT;

ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_file_chk" CHECK (
  "file_size" BETWEEN 1 AND 5242880 AND "file_sha256" ~ '^[0-9a-f]{64}$'
  AND length("file_name") BETWEEN 1 AND 255);
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_encoding_chk" CHECK (
  "detected_encoding" IN ('utf-8', 'utf-8-bom', 'windows-1256')
  AND ("encoding" IS NULL OR "encoding" IN ('utf-8', 'utf-8-bom', 'windows-1256')));
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_counts_chk" CHECK (
  "row_count" >= 0 AND "valid_count" >= 0 AND "error_count" >= 0 AND "duplicate_count" >= 0
  AND "imported_count" >= 0 AND "imported_count" <= "row_count" AND "version" > 0 AND "preview_revision" >= 0);
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_commit_chk" CHECK (
  ("status" = 'COMMITTED') = ("committed_at" IS NOT NULL)
  AND ("status" = 'COMMITTED') = ("commit_mode" IS NOT NULL)
  AND ("status" = 'COMMITTED') = ("committed_by_user_id" IS NOT NULL));
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_row_no_chk" CHECK ("row_no" >= 1 AND "preview_revision" >= 1);

-- Tenant- and source-scoped external identity (DB-01, CLAUDE.md §5), never global. NULLS NOT
-- DISTINCT because integration_id is null for CSV orders (PostgreSQL >= 15).
CREATE UNIQUE INDEX "orders_external_identity_uq" ON "orders" ("workspace_id", "source", "integration_id", "external_id")
  NULLS NOT DISTINCT WHERE "external_id" IS NOT NULL;
-- Search by external ID prefix (FR-013).
CREATE INDEX "orders_external_id_prefix_idx" ON "orders" ("workspace_id", "external_id" text_pattern_ops)
  WHERE "external_id" IS NOT NULL;
-- A file can be committed only once per workspace and kind (T-061 re-import).
CREATE UNIQUE INDEX "import_batches_committed_file_uq" ON "import_batches" ("workspace_id", "kind", "file_sha256")
  WHERE "status" = 'COMMITTED';

-- Append-only tables (DB-08): the privileges below, plus this trigger as defence in depth.
CREATE FUNCTION "ob_reject_append_only_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER "order_status_history_append_only" BEFORE UPDATE OR DELETE ON "order_status_history"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();
CREATE TRIGGER "order_revisions_append_only" BEFORE UPDATE OR DELETE ON "order_revisions"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();
CREATE TRIGGER "notes_append_only" BEFORE UPDATE OR DELETE ON "notes"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- An order's identity never changes after creation: tenant, number and source identity.
CREATE FUNCTION "ob_guard_order_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."order_number" IS DISTINCT FROM OLD."order_number"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."integration_id" IS DISTINCT FROM OLD."integration_id"
     OR NEW."external_id" IS DISTINCT FROM OLD."external_id"
     OR NEW."import_batch_id" IS DISTINCT FROM OLD."import_batch_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'ORDER_IDENTITY_IMMUTABLE: order identity columns cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "orders_identity_guard" BEFORE UPDATE ON "orders"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_order_identity"();

-- Items can be replaced only while the order is a DRAFT (M2-D3). After that only delivered_quantity
-- may change (M3+). The caller holds the order row lock.
CREATE FUNCTION "ob_guard_order_items"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_status "order_status";
BEGIN
  SELECT "status" INTO parent_status FROM "orders"
   WHERE "workspace_id" = OLD."workspace_id" AND "id" = OLD."order_id";
  IF parent_status <> 'DRAFT' THEN
    IF TG_OP = 'DELETE'
       OR NEW."order_id" IS DISTINCT FROM OLD."order_id" OR NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
       OR NEW."quantity" IS DISTINCT FROM OLD."quantity" OR NEW."unit_price_minor" IS DISTINCT FROM OLD."unit_price_minor"
       OR NEW."discount_allocated_minor" IS DISTINCT FROM OLD."discount_allocated_minor"
       OR NEW."name" IS DISTINCT FROM OLD."name" OR NEW."sku" IS DISTINCT FROM OLD."sku"
       OR NEW."line_no" IS DISTINCT FROM OLD."line_no" THEN
      RAISE EXCEPTION 'ORDER_ITEMS_LOCKED: items of a non-draft order cannot change' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "order_items_guard" BEFORE UPDATE OR DELETE ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_order_items"();

-- Least-privilege grants (docs/06 §2). Append-only tables get INSERT and SELECT only.
GRANT SELECT, INSERT, UPDATE ON "customers", "orders", "order_number_counters", "import_batches", "import_rows" TO ob_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "order_items" TO ob_app;
GRANT SELECT, INSERT ON "order_status_history", "order_revisions", "notes", "outbox_events" TO ob_app;
GRANT SELECT ON "customers", "orders", "order_number_counters", "order_items", "order_status_history",
  "order_revisions", "notes", "import_batches", "import_rows", "outbox_events" TO ob_readonly;

