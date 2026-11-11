-- M4: returns, exchanges and refund decisions
-- (docs/02 §6.4, §7.4; docs/06 §4.4; docs/milestones/M4_PLAN.md; DR-007, DR-008, DR-049, DR-050).
--
-- Safety review (docs/06 §7):
-- * Creates new types, tables, indexes, triggers and grants. Existing tables touched, additively:
--   "exceptions" gets a nullable "return_id" column (no default, no rewrite) with a composite FK,
--   an index and an immutability trigger; "order_items" gets a unique index on
--   ("workspace_id", "id") as the target of the tenant-safe FK from "return_items".
-- * Prisma's diff proposed dropping the M1/M3 raw-SQL foreign keys kept outside the model
--   ("exceptions_assignee_user_id_fkey", "exceptions_linked_from_fkey", "invitations_accepted_by_fkey",
--   "jobs_workspace_id_fkey", "notes_revision_fkey", "shipment_events_reevaluates_fkey"); those
--   statements were removed by hand.
-- * No existing row, column or constraint is changed or dropped. No backfill. M1–M3 migrations are
--   unchanged.
-- * Rollback: forward-fix. Before merchant data exists, the new tables can be dropped in reverse
--   dependency order and the "exceptions"."return_id" column dropped without touching M1–M3 data.

-- CreateEnum
CREATE TYPE "return_status" AS ENUM ('REQUESTED', 'ELIGIBILITY_REVIEW', 'APPROVED', 'REJECTED', 'RETURN_IN_TRANSIT', 'RECEIVED', 'INSPECTED', 'RESOLUTION_RECORDED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "return_condition" AS ENUM ('SELLABLE', 'DAMAGED', 'WRONG_ITEM', 'MISSING');

-- CreateEnum
CREATE TYPE "return_resolution_type" AS ENUM ('REFUND_DECISION', 'EXCHANGE_INSTRUCTION', 'STORE_CREDIT_NOTE', 'NO_ACTION');

-- AlterTable
ALTER TABLE "exceptions" ADD COLUMN     "return_id" UUID;

-- CreateTable
CREATE TABLE "return_policies" (
    "workspace_id" UUID NOT NULL,
    "window_days" INTEGER NOT NULL,
    "require_inspection" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "return_policies_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "return_number_counters" (
    "workspace_id" UUID NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "return_number_counters_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "returns" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "return_number" INTEGER NOT NULL,
    "order_id" UUID NOT NULL,
    "status" "return_status" NOT NULL,
    "delivery_basis" TEXT NOT NULL,
    "override_reason" TEXT,
    "delivered_at" TIMESTAMPTZ(6),
    "window_days_applied" INTEGER NOT NULL,
    "outside_window" BOOLEAN NOT NULL,
    "return_shipment_id" UUID,
    "receipt_method" TEXT,
    "rejection_reason_code" TEXT,
    "approved_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6),
    "inspected_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_items" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "requested_qty" INTEGER NOT NULL,
    "approved_qty" INTEGER,
    "received_qty" INTEGER,
    "condition" "return_condition",
    "reason_code" TEXT NOT NULL,
    "reason_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_resolutions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "type" "return_resolution_type" NOT NULL,
    "refund_decision_minor" BIGINT NOT NULL DEFAULT 0,
    "shipping_refund_decision_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "instruction_text" TEXT,
    "superseded_at" TIMESTAMPTZ(6),
    "recorded_by_user_id" UUID NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_resolutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "from_status" "return_status",
    "to_status" "return_status",
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "request_id" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "returns_workspace_id_order_id_idx" ON "returns"("workspace_id", "order_id");

-- CreateIndex
CREATE INDEX "returns_workspace_id_return_shipment_id_idx" ON "returns"("workspace_id", "return_shipment_id");

-- CreateIndex
CREATE INDEX "returns_workspace_id_created_at_id_idx" ON "returns"("workspace_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "returns_workspace_id_status_created_at_id_idx" ON "returns"("workspace_id", "status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "returns_workspace_id_id_key" ON "returns"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "returns_workspace_id_return_number_key" ON "returns"("workspace_id", "return_number");

-- CreateIndex
CREATE INDEX "return_items_workspace_id_order_item_id_idx" ON "return_items"("workspace_id", "order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "return_items_return_id_order_item_id_key" ON "return_items"("return_id", "order_item_id");

-- CreateIndex
CREATE INDEX "return_resolutions_workspace_id_return_id_idx" ON "return_resolutions"("workspace_id", "return_id");

-- CreateIndex
CREATE UNIQUE INDEX "return_resolutions_return_id_revision_no_key" ON "return_resolutions"("return_id", "revision_no");

-- CreateIndex
CREATE INDEX "return_events_workspace_id_return_id_occurred_at_idx" ON "return_events"("workspace_id", "return_id", "occurred_at");

-- CreateIndex
CREATE INDEX "exceptions_workspace_id_return_id_idx" ON "exceptions"("workspace_id", "return_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_workspace_id_id_key" ON "order_items"("workspace_id", "id");

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_workspace_id_return_id_fkey" FOREIGN KEY ("workspace_id", "return_id") REFERENCES "returns"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_policies" ADD CONSTRAINT "return_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_number_counters" ADD CONSTRAINT "return_number_counters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_workspace_id_order_id_fkey" FOREIGN KEY ("workspace_id", "order_id") REFERENCES "orders"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "returns" ADD CONSTRAINT "returns_workspace_id_return_shipment_id_fkey" FOREIGN KEY ("workspace_id", "return_shipment_id") REFERENCES "shipments"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_workspace_id_return_id_fkey" FOREIGN KEY ("workspace_id", "return_id") REFERENCES "returns"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_workspace_id_order_item_id_fkey" FOREIGN KEY ("workspace_id", "order_item_id") REFERENCES "order_items"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_resolutions" ADD CONSTRAINT "return_resolutions_workspace_id_return_id_fkey" FOREIGN KEY ("workspace_id", "return_id") REFERENCES "returns"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_events" ADD CONSTRAINT "return_events_workspace_id_return_id_fkey" FOREIGN KEY ("workspace_id", "return_id") REFERENCES "returns"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddForeignKey (outside the Prisma model: actors are users; membership is checked by the service)
ALTER TABLE "returns" ADD CONSTRAINT "returns_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "return_resolutions" ADD CONSTRAINT "return_resolutions_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "return_policies" ADD CONSTRAINT "return_policies_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================================
-- Raw SQL that Prisma cannot express (ADR-0006)
-- ===========================================================================================

-- Return policy (FR-036)
ALTER TABLE "return_policies" ADD CONSTRAINT "return_policies_window_chk" CHECK ("window_days" BETWEEN 0 AND 365 AND "version" > 0);
ALTER TABLE "return_number_counters" ADD CONSTRAINT "return_number_counters_value_chk" CHECK ("last_value" >= 1000);

-- Returns (docs/02 §6.4)
ALTER TABLE "returns" ADD CONSTRAINT "returns_counters_chk" CHECK (
  "return_number" > 0 AND "version" > 0 AND "window_days_applied" BETWEEN 0 AND 365);
ALTER TABLE "returns" ADD CONSTRAINT "returns_basis_chk" CHECK (
  ("delivery_basis" = 'DELIVERED_SHIPMENT' AND "override_reason" IS NULL AND "delivered_at" IS NOT NULL)
  OR ("delivery_basis" = 'MANAGER_OVERRIDE' AND "override_reason" IS NOT NULL
      AND char_length("override_reason") BETWEEN 1 AND 500 AND "override_reason" !~ '[[:cntrl:]]'));
ALTER TABLE "returns" ADD CONSTRAINT "returns_window_chk" CHECK ("delivered_at" IS NOT NULL OR NOT "outside_window");
ALTER TABLE "returns" ADD CONSTRAINT "returns_receipt_method_chk" CHECK (
  "receipt_method" IS NULL OR "receipt_method" IN ('SHIPMENT', 'DROP_OFF'));
ALTER TABLE "returns" ADD CONSTRAINT "returns_rejection_chk" CHECK (
  "rejection_reason_code" IS NULL OR "rejection_reason_code" IN (
    'OUTSIDE_POLICY_WINDOW', 'USED_OR_DAMAGED_BY_CUSTOMER', 'ITEM_NOT_RETURNABLE', 'DUPLICATE_REQUEST', 'OTHER'));
-- What each status needs to have happened (the service writes these in the same statement).
ALTER TABLE "returns" ADD CONSTRAINT "returns_status_facts_chk" CHECK (
  ("status" <> 'REJECTED' OR "rejection_reason_code" IS NOT NULL)
  AND ("status" NOT IN ('APPROVED', 'RETURN_IN_TRANSIT', 'RECEIVED', 'INSPECTED', 'RESOLUTION_RECORDED', 'CLOSED')
       OR "approved_at" IS NOT NULL)
  AND ("status" <> 'RETURN_IN_TRANSIT' OR "return_shipment_id" IS NOT NULL)
  AND ("status" NOT IN ('RECEIVED', 'INSPECTED', 'RESOLUTION_RECORDED', 'CLOSED')
       OR ("received_at" IS NOT NULL AND "receipt_method" IS NOT NULL))
  AND ("status" NOT IN ('RESOLUTION_RECORDED', 'CLOSED') OR "resolved_at" IS NOT NULL)
  AND (("status" = 'CLOSED') = ("closed_at" IS NOT NULL)));

-- A return's identity never changes.
CREATE FUNCTION "ob_guard_return"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."return_number" IS DISTINCT FROM OLD."return_number"
     OR NEW."order_id" IS DISTINCT FROM OLD."order_id"
     OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'RETURN_IDENTITY_IMMUTABLE: return identity columns cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "returns_guard" BEFORE UPDATE ON "returns"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_return"();

-- Return items (FR-030, FR-033)
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_qty_chk" CHECK (
  "requested_qty" > 0
  AND ("approved_qty" IS NULL OR "approved_qty" BETWEEN 0 AND "requested_qty")
  AND ("received_qty" IS NULL OR ("approved_qty" IS NOT NULL AND "received_qty" BETWEEN 0 AND "approved_qty")));
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_condition_chk" CHECK (
  "condition" IS NULL
  OR ("received_qty" IS NOT NULL AND (
       ("condition" = 'MISSING' AND "received_qty" < "approved_qty")
       OR ("condition" <> 'MISSING' AND "received_qty" >= 1))));
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_reason_chk" CHECK (
  "reason_code" IN ('CHANGED_MIND', 'DEFECTIVE', 'DAMAGED_IN_TRANSIT', 'WRONG_ITEM_SENT', 'NOT_AS_DESCRIBED', 'SIZE_OR_FIT', 'LATE_DELIVERY', 'OTHER')
  AND ("reason_note" IS NULL OR (char_length("reason_note") BETWEEN 1 AND 500 AND "reason_note" !~ '[[:cntrl:]]'))
  AND ("reason_code" <> 'OTHER' OR "reason_note" IS NOT NULL));

-- The item and the request never change; quantities only move forward from NULL.
CREATE FUNCTION "ob_guard_return_item"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id"
     OR NEW."return_id" IS DISTINCT FROM OLD."return_id"
     OR NEW."order_item_id" IS DISTINCT FROM OLD."order_item_id"
     OR NEW."requested_qty" IS DISTINCT FROM OLD."requested_qty"
     OR NEW."reason_code" IS DISTINCT FROM OLD."reason_code"
     OR NEW."reason_note" IS DISTINCT FROM OLD."reason_note"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'RETURN_ITEM_IMMUTABLE: a requested item cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "return_items_guard" BEFORE UPDATE ON "return_items"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_return_item"();
CREATE TRIGGER "return_items_no_delete" BEFORE DELETE ON "return_items"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- DB-04 (FR-030): Σ requested quantity over returns that still reserve units (not REJECTED or
-- CANCELLED) never exceeds the item's delivered quantity. The order item row is locked first, so two
-- transactions checking the same item run one after the other and the second one sees the first.
CREATE FUNCTION "ob_assert_return_cap"(p_workspace UUID, p_order_item UUID) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  delivered INTEGER;
  reserved INTEGER;
BEGIN
  SELECT "delivered_quantity" INTO delivered FROM "order_items"
   WHERE "workspace_id" = p_workspace AND "id" = p_order_item FOR UPDATE;
  SELECT COALESCE(SUM(i."requested_qty"), 0) INTO reserved
    FROM "return_items" i JOIN "returns" r ON r."workspace_id" = i."workspace_id" AND r."id" = i."return_id"
   WHERE i."workspace_id" = p_workspace AND i."order_item_id" = p_order_item
     AND r."status" NOT IN ('REJECTED', 'CANCELLED');
  IF reserved > COALESCE(delivered, 0) THEN
    RAISE EXCEPTION 'RETURN_QUANTITY_CAP: % units reserved, % delivered', reserved, COALESCE(delivered, 0)
      USING ERRCODE = 'P0001';
  END IF;
END;
$$;
CREATE FUNCTION "ob_check_return_item_cap"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "ob_assert_return_cap"(NEW."workspace_id", NEW."order_item_id");
  RETURN NULL;
END;
$$;
CREATE TRIGGER "return_items_cap" AFTER INSERT ON "return_items"
  FOR EACH ROW EXECUTE FUNCTION "ob_check_return_item_cap"();
-- Reopening a rejected or cancelled return reserves its units again (R11).
CREATE FUNCTION "ob_check_return_reopen_cap"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item RECORD;
BEGIN
  IF OLD."status" IN ('REJECTED', 'CANCELLED') AND NEW."status" NOT IN ('REJECTED', 'CANCELLED') THEN
    FOR item IN SELECT "order_item_id" FROM "return_items"
                 WHERE "workspace_id" = NEW."workspace_id" AND "return_id" = NEW."id"
                 ORDER BY "order_item_id" LOOP
      PERFORM "ob_assert_return_cap"(NEW."workspace_id", item."order_item_id");
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "returns_reopen_cap" AFTER UPDATE OF "status" ON "returns"
  FOR EACH ROW EXECUTE FUNCTION "ob_check_return_reopen_cap"();

-- Resolutions (FR-034, DR-007): decisions only, exact minor units, append-only revisions.
ALTER TABLE "return_resolutions" ADD CONSTRAINT "return_resolutions_amounts_chk" CHECK (
  "currency" = 'EGP' AND "revision_no" >= 1
  AND "refund_decision_minor" BETWEEN 0 AND 999999999999999
  AND "shipping_refund_decision_minor" BETWEEN 0 AND 999999999999999
  AND (("type" = 'REFUND_DECISION' AND "refund_decision_minor" + "shipping_refund_decision_minor" > 0)
       OR ("type" <> 'REFUND_DECISION' AND "refund_decision_minor" = 0 AND "shipping_refund_decision_minor" = 0)));
ALTER TABLE "return_resolutions" ADD CONSTRAINT "return_resolutions_text_chk" CHECK (
  ("instruction_text" IS NULL OR char_length("instruction_text") BETWEEN 1 AND 2000)
  AND ("type" NOT IN ('EXCHANGE_INSTRUCTION', 'STORE_CREDIT_NOTE') OR "instruction_text" IS NOT NULL));
CREATE UNIQUE INDEX "return_resolutions_current_uq" ON "return_resolutions" ("return_id") WHERE "superseded_at" IS NULL;
-- Only the superseded stamp may be set, once; nothing else changes and nothing is deleted.
CREATE FUNCTION "ob_guard_return_resolution"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."superseded_at" IS NOT NULL OR NEW."superseded_at" IS NULL
     OR (to_jsonb(NEW) - 'superseded_at') IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_at') THEN
    RAISE EXCEPTION 'APPEND_ONLY: a recorded resolution cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "return_resolutions_guard" BEFORE UPDATE OR DELETE ON "return_resolutions"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_return_resolution"();

-- Return history (append-only)
ALTER TABLE "return_events" ADD CONSTRAINT "return_events_action_chk" CHECK ("action" IN (
  'REQUESTED', 'VALIDATED', 'APPROVED', 'REJECTED', 'SHIPMENT_LINKED', 'IN_TRANSIT', 'RECEIVED',
  'INSPECTED', 'RESOLUTION_RECORDED', 'CLOSED', 'CANCELLED', 'REOPENED', 'NOTE_ADDED'));
ALTER TABLE "return_events" ADD CONSTRAINT "return_events_reason_chk" CHECK (
  "reason" IS NULL OR char_length("reason") BETWEEN 1 AND 2000);
ALTER TABLE "return_events" ADD CONSTRAINT "return_events_actor_chk" CHECK (
  ("actor_type" = 'USER' AND "actor_user_id" IS NOT NULL) OR ("actor_type" = 'SYSTEM' AND "actor_user_id" IS NULL));
ALTER TABLE "return_events" ADD CONSTRAINT "return_events_payload_chk" CHECK (jsonb_typeof("payload_json") = 'object');
CREATE TRIGGER "return_events_append_only" BEFORE UPDATE OR DELETE ON "return_events"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- Issues about a return (RETURN_OVERDUE) keep their link.
CREATE FUNCTION "ob_guard_exception_return"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."return_id" IS DISTINCT FROM OLD."return_id" THEN
    RAISE EXCEPTION 'EXCEPTION_IDENTITY_IMMUTABLE: exception identity columns cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "exceptions_return_guard" BEFORE UPDATE OF "return_id" ON "exceptions"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_exception_return"();
CREATE INDEX "returns_overdue_sweep_idx" ON "returns" ("approved_at") WHERE "status" = 'APPROVED';

-- Least-privilege grants (docs/06 §2; DR-039: the worker uses ob_app).
GRANT SELECT, INSERT, UPDATE ON "return_policies", "return_number_counters", "returns", "return_items" TO ob_app;
GRANT SELECT, INSERT ON "return_resolutions", "return_events" TO ob_app;
GRANT UPDATE ("superseded_at") ON "return_resolutions" TO ob_app;
GRANT SELECT ON "return_policies", "return_number_counters", "returns", "return_items",
  "return_resolutions", "return_events" TO ob_readonly;
