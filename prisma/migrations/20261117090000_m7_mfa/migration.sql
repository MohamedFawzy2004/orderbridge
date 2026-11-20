-- M7 slice 4: TOTP MFA (FR-010, SEC-032, M7 D-2 / DR-055).
-- user_mfa and mfa_recovery_codes are identity tables: ob_app only. ob_worker gets nothing
-- (the worker never verifies a person) and ob_readonly gets nothing (sealed secrets, code hashes).

CREATE TYPE "mfa_status" AS ENUM ('PENDING', 'ACTIVE', 'DISABLED');

CREATE TABLE "user_mfa" (
    "user_id" UUID NOT NULL,
    "status" "mfa_status" NOT NULL,
    "secret_ciphertext" TEXT NOT NULL,
    "key_version" INTEGER NOT NULL,
    "last_used_step" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(6),
    "disabled_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_mfa_pkey" PRIMARY KEY ("user_id")
);

CREATE TABLE "mfa_recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mfa_recovery_codes_user_id_code_hash_key" ON "mfa_recovery_codes"("user_id", "code_hash");

ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An ACTIVE factor was confirmed; a DISABLED one records when. A step is a non-negative counter.
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_state_chk" CHECK (
  ("status" = 'PENDING' AND "confirmed_at" IS NULL AND "disabled_at" IS NULL)
  OR ("status" = 'ACTIVE' AND "confirmed_at" IS NOT NULL AND "disabled_at" IS NULL)
  OR ("status" = 'DISABLED' AND "disabled_at" IS NOT NULL)
);
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_step_chk" CHECK ("last_used_step" IS NULL OR "last_used_step" >= 0);
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_key_version_chk" CHECK ("key_version" >= 1);
-- A recovery code is used or revoked at most once, never both.
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_once_chk" CHECK ("used_at" IS NULL OR "revoked_at" IS NULL);

ALTER TABLE "workspaces" ADD COLUMN "require_mfa" BOOLEAN NOT NULL DEFAULT false;

GRANT SELECT, INSERT, UPDATE ON "user_mfa", "mfa_recovery_codes" TO ob_app;
