-- M1 identity, tenancy, audit and idempotency (docs/06 §4.1, §4.6).
-- Migration notes (docs/06 §7): creates new tables only, on an empty schema; locks are taken on new,
-- empty objects, so expected duration is well under one second. Rollback: none needed for an initial
-- migration on an empty database; forward-fix in a later migration. Never run against a database
-- holding real data without a verified backup.

-- CreateEnum
CREATE TYPE "role" AS ENUM ('OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER');

-- CreateEnum
CREATE TYPE "membership_status" AS ENUM ('ACTIVE', 'REMOVED');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "actor_type" AS ENUM ('USER', 'SYSTEM', 'ANONYMOUS');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "email_verified_at" TIMESTAMPTZ(6),
    "status" "user_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "mfa_verified_at" TIMESTAMPTZ(6),
    "ip_hash" TEXT,
    "user_agent_hash" TEXT,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_resets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "role" NOT NULL,
    "status" "membership_status" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "role" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "accepted_by_user_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "invited_by_user_id" UUID,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID,
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "request_id" TEXT,
    "ip_hash" TEXT,
    "summary_json" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "scope_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("scope_id","user_id","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "password_resets_token_hash_key" ON "password_resets"("token_hash");

-- CreateIndex
CREATE INDEX "password_resets_user_id_idx" ON "password_resets"("user_id");

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_workspace_id_idx" ON "invitations"("workspace_id");

-- CreateIndex
CREATE INDEX "audit_events_workspace_id_occurred_at_id_idx" ON "audit_events"("workspace_id", "occurred_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_workspace_id_actor_user_id_occurred_at_idx" ON "audit_events"("workspace_id", "actor_user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================================
-- Raw SQL that Prisma cannot express (ADR-0006)
-- ===========================================================================================

-- Data-shape checks
ALTER TABLE "users" ADD CONSTRAINT "users_email_normalized_chk" CHECK ("email" = lower(btrim("email")) AND length("email") BETWEEN 3 AND 254);
ALTER TABLE "users" ADD CONSTRAINT "users_display_name_chk" CHECK (length(btrim("display_name")) BETWEEN 1 AND 100);
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_expiry_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_expiry_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_currency_chk" CHECK ("currency" = 'EGP');
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_name_chk" CHECK (length(btrim("name")) BETWEEN 2 AND 80);
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_version_chk" CHECK ("version" > 0);
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_version_chk" CHECK ("version" > 0);
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_status_ended_chk" CHECK (("status" = 'ACTIVE') = ("ended_at" IS NULL));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_email_normalized_chk" CHECK ("email" = lower(btrim("email")));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_single_outcome_chk" CHECK (NOT ("accepted_at" IS NOT NULL AND "revoked_at" IS NOT NULL));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_acceptor_chk" CHECK (("accepted_at" IS NULL) = ("accepted_by_user_id" IS NULL));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_by_fkey" FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT;
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_expiry_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_chk" CHECK (("actor_type" = 'USER') = ("actor_user_id" IS NOT NULL));

-- Partial unique / partial indexes (docs/06 §4.1)
CREATE UNIQUE INDEX "memberships_one_active_per_user_uq" ON "memberships" ("workspace_id", "user_id") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "invitations_one_pending_per_email_uq" ON "invitations" ("workspace_id", "email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
CREATE INDEX "sessions_active_by_user_idx" ON "sessions" ("user_id") WHERE "revoked_at" IS NULL;

-- At least one ACTIVE OWNER per workspace (docs/06 §4.1, FR-006). The workspace row is locked first so
-- two concurrent demotions cannot both observe the other owner and leave the workspace ownerless.
CREATE FUNCTION "ob_guard_last_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  remaining integer;
BEGIN
  IF OLD."role" = 'OWNER' AND OLD."status" = 'ACTIVE'
     AND (TG_OP = 'DELETE' OR NEW."role" <> 'OWNER' OR NEW."status" <> 'ACTIVE') THEN
    PERFORM 1 FROM "workspaces" WHERE "id" = OLD."workspace_id" FOR UPDATE;
    SELECT count(*) INTO remaining FROM "memberships"
     WHERE "workspace_id" = OLD."workspace_id" AND "role" = 'OWNER' AND "status" = 'ACTIVE';
    IF remaining = 0 THEN
      RAISE EXCEPTION 'LAST_OWNER: workspace must keep at least one active owner' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "memberships_last_owner_guard"
  AFTER UPDATE OR DELETE ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "ob_guard_last_owner"();

-- Append-only audit (docs/06 DB-08, T-041): privileges below plus this trigger as defence in depth.
CREATE FUNCTION "ob_reject_audit_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER "audit_events_append_only"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_audit_mutation"();

-- Least-privilege grants (docs/06 §2). Roles are created by docker/postgres/init (and in CI).
-- The app role cannot DELETE business rows (no soft/hard delete reflex) except expired idempotency keys,
-- and can only INSERT/SELECT audit events. No grant on _prisma_migrations.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON "users", "sessions", "password_resets", "workspaces", "memberships", "invitations" TO ob_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "idempotency_keys" TO ob_app;
GRANT SELECT, INSERT ON "audit_events" TO ob_app;
GRANT SELECT ON "users", "sessions", "password_resets", "workspaces", "memberships", "invitations", "idempotency_keys", "audit_events" TO ob_readonly;
