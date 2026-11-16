-- M6: WooCommerce integration (FR-045…FR-049, docs/06 §4.6, docs/08 §3, SEC-015…SEC-018).
-- Additive: earlier migrations unchanged. No existing order has an integration (WOOCOMMERCE was never written).
-- CreateEnum
CREATE TYPE "integration_kind" AS ENUM ('WOOCOMMERCE');

-- CreateEnum
CREATE TYPE "integration_status" AS ENUM ('ACTIVE', 'CREDENTIAL_ERROR', 'DISABLED');

-- CreateEnum
CREATE TYPE "integration_secret_kind" AS ENUM ('CONSUMER_KEY', 'CONSUMER_SECRET', 'WEBHOOK_SECRET');

-- CreateEnum
CREATE TYPE "inbox_channel" AS ENUM ('WEBHOOK', 'BACKFILL');

-- CreateEnum
CREATE TYPE "inbox_status" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'IGNORED_STALE', 'CONFLICT', 'QUARANTINED');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "source_modified_at" TIMESTAMPTZ(6),
ADD COLUMN     "source_payload_sha256" TEXT;

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "discard_reason" TEXT,
ADD COLUMN     "discarded_at" TIMESTAMPTZ(6),
ADD COLUMN     "discarded_by_user_id" UUID;

-- CreateTable
CREATE TABLE "integrations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "integration_kind" NOT NULL,
    "public_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "store_url" TEXT NOT NULL,
    "status" "integration_status" NOT NULL DEFAULT 'ACTIVE',
    "last_webhook_at" TIMESTAMPTZ(6),
    "last_sync_at" TIMESTAMPTZ(6),
    "last_sync_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_tested_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_secrets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "integration_id" UUID NOT NULL,
    "kind" "integration_secret_kind" NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "key_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotated_at" TIMESTAMPTZ(6),

    CONSTRAINT "integration_secrets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_inbox" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "integration_id" UUID NOT NULL,
    "channel" "inbox_channel" NOT NULL,
    "topic" TEXT NOT NULL,
    "resource_id" TEXT,
    "webhook_id" TEXT,
    "delivery_id" TEXT,
    "dedup_key" TEXT NOT NULL,
    "payload_sha256" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "resource_modified_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "inbox_status" NOT NULL DEFAULT 'RECEIVED',
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "processed_at" TIMESTAMPTZ(6),
    "order_id" UUID,

    CONSTRAINT "webhook_inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_cursors" (
    "integration_id" UUID NOT NULL,
    "resource" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "cursor_value" TIMESTAMPTZ(6),
    "overlap_seconds" INTEGER NOT NULL DEFAULT 600,
    "last_run_at" TIMESTAMPTZ(6),
    "last_result" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sync_cursors_pkey" PRIMARY KEY ("integration_id","resource")
);

-- CreateIndex
CREATE UNIQUE INDEX "integrations_public_id_key" ON "integrations"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "integrations_workspace_id_id_key" ON "integrations"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "integrations_workspace_id_kind_store_url_key" ON "integrations"("workspace_id", "kind", "store_url");

-- CreateIndex
CREATE INDEX "integration_secrets_integration_id_kind_idx" ON "integration_secrets"("integration_id", "kind");

-- CreateIndex
CREATE INDEX "webhook_inbox_workspace_id_received_at_id_idx" ON "webhook_inbox"("workspace_id", "received_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "webhook_inbox_integration_id_status_idx" ON "webhook_inbox"("integration_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_inbox_integration_id_dedup_key_key" ON "webhook_inbox"("integration_id", "dedup_key");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_workspace_id_integration_id_fkey" FOREIGN KEY ("workspace_id", "integration_id") REFERENCES "integrations"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_secrets" ADD CONSTRAINT "integration_secrets_workspace_id_integration_id_fkey" FOREIGN KEY ("workspace_id", "integration_id") REFERENCES "integrations"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_inbox" ADD CONSTRAINT "webhook_inbox_workspace_id_integration_id_fkey" FOREIGN KEY ("workspace_id", "integration_id") REFERENCES "integrations"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_cursors" ADD CONSTRAINT "sync_cursors_workspace_id_integration_id_fkey" FOREIGN KEY ("workspace_id", "integration_id") REFERENCES "integrations"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable (D-4: storefront customer identity, scoped to the integration)
ALTER TABLE "customers" ADD COLUMN     "integration_id" UUID,
ADD COLUMN     "external_customer_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "customers_workspace_id_integration_id_external_customer_id_key" ON "customers"("workspace_id", "integration_id", "external_customer_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_workspace_id_integration_id_fkey" FOREIGN KEY ("workspace_id", "integration_id") REFERENCES "integrations"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------------
-- Constraints the ORM cannot express
-- ------------------------------------------------------------------------------------------------
ALTER TABLE "integrations"
  ADD CONSTRAINT "integrations_public_id_chk" CHECK ("public_id" ~ '^[A-Za-z0-9_-]{32,64}$'),
  ADD CONSTRAINT "integrations_store_url_chk" CHECK ("store_url" ~ '^https?://[^/?#@\s]+$' AND length("store_url") <= 255),
  ADD CONSTRAINT "integrations_name_chk" CHECK (length(btrim("name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "integrations_failures_chk" CHECK ("consecutive_failures" >= 0 AND "version" >= 1);

-- One current secret per kind (SEC-018); rotated rows keep rotated_at.
CREATE UNIQUE INDEX "integration_secrets_current_uq" ON "integration_secrets" ("integration_id", "kind") WHERE "rotated_at" IS NULL;
ALTER TABLE "integration_secrets"
  ADD CONSTRAINT "integration_secrets_ciphertext_chk" CHECK ("ciphertext" ~ '^v[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  ADD CONSTRAINT "integration_secrets_key_version_chk" CHECK ("key_version" >= 1);

-- A secret row never changes except being marked rotated once; it is never deleted.
CREATE OR REPLACE FUNCTION "ob_guard_integration_secret"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'integration secrets are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."ciphertext" <> OLD."ciphertext" OR NEW."kind" <> OLD."kind" OR NEW."key_version" <> OLD."key_version"
     OR NEW."integration_id" <> OLD."integration_id" OR NEW."workspace_id" <> OLD."workspace_id"
     OR NEW."created_at" <> OLD."created_at"
     OR (OLD."rotated_at" IS NOT NULL AND NEW."rotated_at" IS DISTINCT FROM OLD."rotated_at") THEN
    RAISE EXCEPTION 'integration secret facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "integration_secrets_guard" BEFORE UPDATE OR DELETE ON "integration_secrets"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_integration_secret"();

-- Inbox: what was received never changes; only the processing outcome does (docs/08 §3 step 5–8).
ALTER TABLE "webhook_inbox"
  ADD CONSTRAINT "webhook_inbox_sha_chk" CHECK ("payload_sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "webhook_inbox_topic_chk" CHECK ("topic" ~ '^[a-z_]{1,32}(\.[a-z_]{1,32})?$'),
  ADD CONSTRAINT "webhook_inbox_attempts_chk" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "webhook_inbox_processed_chk" CHECK (("status" = 'RECEIVED') = ("processed_at" IS NULL));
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
     OR NEW."resource_modified_at" IS DISTINCT FROM OLD."resource_modified_at" THEN
    RAISE EXCEPTION 'inbox facts are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "webhook_inbox_guard" BEFORE UPDATE OR DELETE ON "webhook_inbox"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_webhook_inbox"();

ALTER TABLE "sync_cursors"
  ADD CONSTRAINT "sync_cursors_resource_chk" CHECK ("resource" ~ '^[a-z_]{1,32}$'),
  ADD CONSTRAINT "sync_cursors_overlap_chk" CHECK ("overlap_seconds" BETWEEN 0 AND 86400);

-- A storefront customer ID always comes with its integration, and is a WooCommerce numeric ID.
ALTER TABLE "customers"
  ADD CONSTRAINT "customers_external_identity_chk" CHECK (("integration_id" IS NULL) = ("external_customer_id" IS NULL)),
  ADD CONSTRAINT "customers_external_id_format_chk" CHECK ("external_customer_id" IS NULL OR "external_customer_id" ~ '^[1-9][0-9]{0,19}$');

-- orders_source_identity_chk (M2) already requires integration_id + external_id for WOOCOMMERCE.
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_source_sha_chk" CHECK ("source_payload_sha256" IS NULL OR "source_payload_sha256" ~ '^[0-9a-f]{64}$');

-- Discarding a job needs who, when and why (FR-048).
ALTER TABLE "jobs"
  ADD CONSTRAINT "jobs_discard_chk" CHECK (
    ("status" = 'DISCARDED') = ("discarded_at" IS NOT NULL)
    AND ("discarded_at" IS NULL OR ("discard_reason" IS NOT NULL AND length(btrim("discard_reason")) >= 3)));

-- Grants: the runtime role never deletes; the read-only role never sees secret ciphertext.
GRANT SELECT, INSERT, UPDATE ON "integrations", "integration_secrets", "webhook_inbox", "sync_cursors" TO ob_app;
GRANT SELECT ON "integrations", "webhook_inbox", "sync_cursors" TO ob_readonly;
