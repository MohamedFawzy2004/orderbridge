-- M2: saved, versioned CSV mapping profiles (DR-034, owner decision 2026-11-09; docs/06 §4.2,
-- docs/07 §3.3, docs/17 M2 schema).
--
-- Safety review (docs/06 §7):
-- * Adds one table and one nullable column. No existing row, column or constraint is changed or
--   dropped; no backfill (existing batches keep mapping_profile_id NULL).
-- * Locks: ADD COLUMN without a default and the new foreign key take a brief ACCESS EXCLUSIVE /
--   SHARE ROW EXCLUSIVE lock on "import_batches" and "workspaces". No table rewrite.
-- * Expected duration: well under a second on the M2 fixture (measured in the upgrade check).
-- * Rollback: forward-fix. Before merchant data exists, drop the column, then the table.

-- CreateTable
CREATE TABLE "mapping_profiles" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "import_kind" NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "config_json" JSONB NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mapping_profiles_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "import_batches" ADD COLUMN "mapping_profile_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "mapping_profiles_workspace_id_id_key" ON "mapping_profiles"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "mapping_profiles_workspace_id_kind_name_version_key" ON "mapping_profiles"("workspace_id", "kind", "name", "version");

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_workspace_id_mapping_profile_id_fkey" FOREIGN KEY ("workspace_id", "mapping_profile_id") REFERENCES "mapping_profiles"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mapping_profiles" ADD CONSTRAINT "mapping_profiles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Database-enforced invariants (not only the API).
ALTER TABLE "mapping_profiles" ADD CONSTRAINT "mapping_profiles_name_chk" CHECK (
  char_length("name") BETWEEN 1 AND 80 AND "name" = btrim("name") AND "name" !~ '[[:cntrl:]]');
ALTER TABLE "mapping_profiles" ADD CONSTRAINT "mapping_profiles_version_chk" CHECK ("version" >= 1);
ALTER TABLE "mapping_profiles" ADD CONSTRAINT "mapping_profiles_config_chk" CHECK (
  jsonb_typeof("config_json") = 'object' AND jsonb_typeof("config_json" -> 'mapping') = 'object');

-- Append-only: a change is a new version, never an edit (docs/06 §4.2).
CREATE TRIGGER "mapping_profiles_append_only" BEFORE UPDATE OR DELETE ON "mapping_profiles"
  FOR EACH ROW EXECUTE FUNCTION "ob_reject_append_only_mutation"();

-- Least-privilege grants (docs/06 §2).
GRANT SELECT, INSERT ON "mapping_profiles" TO ob_app;
GRANT SELECT ON "mapping_profiles" TO ob_readonly;
