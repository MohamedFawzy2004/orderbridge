import { z } from 'zod';

/**
 * Audit categories drive the scoped `audit.read` rule (docs/02 §5):
 * OPERATIONS_MANAGER sees `operations`, FINANCE sees `financial`, SUPPORT_AGENT sees own actions.
 * M2 adds `operations` events for orders and imports; PII reveals are `security` events.
 * M3 adds shipment and exception `operations` events and calendar/SLA `administration` events.
 * M4 adds return `operations` events; a recorded refund decision is `financial` (FINANCE sees it).
 * M6 adds store connection events (`administration`; secret rotation and credential errors are
 * `security`) and failed-job console actions (`operations`).
 * M7 adds MFA events and the workspace MFA policy change (`security`).
 * M7 slice 5 adds customer anonymization (`security`) and the system retention sweep
 * (`administration`, no workspace).
 */
export const AUDIT_CATEGORIES = ['security', 'administration', 'operations', 'financial'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_ACTIONS = {
  'auth.registered': 'security',
  'auth.email_verified': 'security',
  'auth.login_succeeded': 'security',
  'auth.login_failed': 'security',
  'auth.login_locked': 'security',
  'auth.logout': 'security',
  'auth.session_revoked': 'security',
  'auth.sessions_revoked_all': 'security',
  'auth.password_reset_requested': 'security',
  'auth.password_reset_completed': 'security',
  'auth.mfa_enrolment_started': 'security',
  'auth.mfa_enabled': 'security',
  'auth.mfa_disabled': 'security',
  'auth.mfa_verified': 'security',
  'auth.mfa_failed': 'security',
  'auth.mfa_locked': 'security',
  'auth.mfa_recovery_code_used': 'security',
  'auth.mfa_recovery_codes_regenerated': 'security',
  'workspace.mfa_policy_changed': 'security',
  'workspace.created': 'administration',
  'workspace.settings_updated': 'administration',
  'invitation.created': 'administration',
  'invitation.revoked': 'administration',
  'invitation.accepted': 'administration',
  'member.role_changed': 'administration',
  'member.removed': 'administration',
  'order.created': 'operations',
  'order.updated': 'operations',
  'order.transitioned': 'operations',
  'order.note_added': 'operations',
  'customer.pii.revealed': 'security',
  'customer.anonymized': 'security',
  'export.created': 'security',
  'import.uploaded': 'operations',
  'import.previewed': 'operations',
  'import.committed': 'operations',
  'import.discarded': 'operations',
  'import.error_report.downloaded': 'security',
  'mapping_profile.created': 'operations',
  'carrier_account.created': 'operations',
  'status_mapping.version_created': 'operations',
  'status_mapping.reevaluation_requested': 'operations',
  'shipment.created': 'operations',
  'shipment.transitioned': 'operations',
  'shipment_events.imported': 'operations',
  'exception.opened': 'operations',
  'exception.assigned': 'operations',
  'exception.unassigned': 'operations',
  'exception.transitioned': 'operations',
  'exception.snoozed': 'operations',
  'exception.unsnoozed': 'operations',
  'exception.escalated': 'operations',
  'exception.note_added': 'operations',
  'exception.auto_resolved': 'operations',
  'business_calendar.updated': 'administration',
  'sla_policies.updated': 'administration',
  'return.created': 'operations',
  'return.transitioned': 'operations',
  'return.received': 'operations',
  'return.inspected': 'operations',
  'return.resolution_recorded': 'financial',
  'return.note_added': 'operations',
  'return_policy.updated': 'administration',
  'fee_agreement.version_created': 'financial',
  'cod_statement.committed': 'financial',
  'cod_statement.matching_run': 'financial',
  'cod_statement.reviewed': 'financial',
  'cod_statement.exported': 'financial',
  'cod_line.decided': 'financial',
  'cod_adjustment.created': 'financial',
  'cod_adjustment.reviewed': 'financial',
  'integration.connected': 'administration',
  'integration.secrets_rotated': 'security',
  'integration.disabled': 'administration',
  'integration.sync_requested': 'operations',
  'integration.credential_error': 'security',
  'job.retried': 'operations',
  'job.discarded': 'operations',
  'retention.purged': 'administration',
  'outbox.replayed': 'operations',
} as const satisfies Record<string, AuditCategory>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export const AuditActionSchema = z.enum(
  Object.keys(AUDIT_ACTIONS) as [AuditAction, ...AuditAction[]],
);

export const AuditEventSchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  actorType: z.enum(['USER', 'SYSTEM', 'ANONYMOUS']),
  actorUserId: z.uuid().nullable(),
  actorDisplayName: z.string().nullable(),
  action: z.string(),
  category: z.enum(AUDIT_CATEGORIES),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  requestId: z.string().nullable(),
  summary: z.record(z.string(), z.unknown()),
});

export const AuditListQuerySchema = z
  .object({
    actorUserId: z.uuid().optional(),
    action: AuditActionSchema.optional(),
    targetType: z.string().max(64).optional(),
    targetId: z.string().max(64).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();

export const AuditListResponseSchema = z.object({
  data: z.array(AuditEventSchema),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});

export type AuditEvent = z.infer<typeof AuditEventSchema>;
export type AuditListQuery = z.infer<typeof AuditListQuerySchema>;
