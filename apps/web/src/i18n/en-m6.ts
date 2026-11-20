/**
 * M6 strings needed outside the integration screens: audit-log labels (the audit page lists every
 * action).
 */
export const enM6 = {
  /* ---------- Audit labels ---------- */
  'audit.action.integration.connected': 'Store connected',
  'audit.action.integration.secrets_rotated': 'Store credentials replaced',
  'audit.action.integration.disabled': 'Store connection disabled',
  'audit.action.integration.sync_requested': 'Store sync requested',
  'audit.action.integration.credential_error': 'Store refused the API keys',
  'audit.action.job.retried': 'Failed job retried',
  'audit.action.job.discarded': 'Failed job discarded',
  'audit.action.customer.anonymized': 'Customer anonymized',
  'audit.action.retention.purged': 'Old data removed by the retention schedule',
  'audit.action.outbox.replayed': 'Missed events queued again for a background consumer',
  'audit.action.export.created': 'List exported to CSV',
} as const;
