-- The M2 rule "one committed file per workspace and import kind" is too wide for COD statements:
-- two carrier accounts can send byte-identical files, and a corrected statement may be the same
-- file reissued (T-007, T-012). COD statements keep their own rule, scoped per carrier account and
-- waived for declared corrections: "cod_statements_file_once_key" (20261115090000_m5_cod).
-- Other import kinds keep the M2 rule unchanged.
DROP INDEX "import_batches_committed_file_uq";
CREATE UNIQUE INDEX "import_batches_committed_file_uq" ON "import_batches" ("workspace_id", "kind", "file_sha256")
  WHERE "status" = 'COMMITTED' AND "kind" <> 'COD_STATEMENT';
