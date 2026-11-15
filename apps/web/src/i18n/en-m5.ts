/**
 * M5 strings needed outside the COD screens: audit-log labels (the audit page lists every action).
 * The COD screen strings live in `en-cod.ts` and load with the COD chunks.
 */
export const enM5 = {
  /* ---------- Audit labels ---------- */
  'audit.action.fee_agreement.version_created': 'Fee agreement version added',
  'audit.action.cod_statement.committed': 'COD statement imported',
  'audit.action.cod_statement.matching_run': 'COD matching run',
  'audit.action.cod_statement.reviewed': 'COD statement review step',
  'audit.action.cod_statement.exported': 'COD statement exported',
  'audit.action.cod_line.decided': 'COD line decision recorded',
  'audit.action.cod_adjustment.created': 'COD adjustment created',
  'audit.action.cod_adjustment.reviewed': 'COD adjustment review step',
} as const;
