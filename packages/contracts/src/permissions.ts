import type { Role } from './roles.js';

/**
 * Fixed MVP permission matrix — docs/02_REQUIREMENTS.md §5 (approved, DR-019).
 *
 * `Y` allowed · `N` denied · `S` scoped: the route is reachable, and the domain service applies
 * the scope condition from the matrix note (for example "own actions only"). Every row is also
 * limited to the caller's workspace by the tenancy middleware. Configurable permissions are V2.
 */
export type Grant = 'Y' | 'N' | 'S';

type Row = Readonly<Record<Role, Grant>>;

const row = (
  OWNER: Grant,
  OPERATIONS_MANAGER: Grant,
  SUPPORT_AGENT: Grant,
  FINANCE: Grant,
  VIEWER: Grant,
): Row => ({ OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT, FINANCE, VIEWER });

export const PERMISSION_MATRIX = {
  'workspace.read': row('Y', 'Y', 'Y', 'Y', 'Y'),
  'workspace.settings.manage': row('Y', 'N', 'N', 'N', 'N'),
  'member.read': row('Y', 'S', 'N', 'N', 'N'),
  'member.manage': row('Y', 'N', 'N', 'N', 'N'),
  'integration.manage': row('Y', 'N', 'N', 'N', 'N'),
  'integration.health.read': row('Y', 'Y', 'N', 'N', 'N'),
  'audit.read': row('Y', 'S', 'S', 'S', 'N'),
  'order.read': row('Y', 'Y', 'Y', 'S', 'Y'),
  'customer.pii.reveal': row('Y', 'Y', 'S', 'N', 'N'),
  'order.create': row('Y', 'Y', 'N', 'N', 'N'),
  'order.import': row('Y', 'Y', 'N', 'N', 'N'),
  'order.transition': row('Y', 'Y', 'N', 'N', 'N'),
  'note.create': row('Y', 'Y', 'Y', 'S', 'N'),
  'shipment.manage': row('Y', 'Y', 'N', 'N', 'N'),
  'shipment.import_events': row('Y', 'Y', 'N', 'N', 'N'),
  'status_mapping.manage': row('Y', 'Y', 'N', 'N', 'N'),
  'exception.read': row('Y', 'Y', 'Y', 'S', 'Y'),
  'exception.create': row('Y', 'Y', 'Y', 'S', 'N'),
  'exception.assign': row('Y', 'Y', 'S', 'S', 'N'),
  'exception.transition': row('Y', 'Y', 'S', 'S', 'N'),
  'exception.close': row('Y', 'Y', 'N', 'S', 'N'),
  'exception.reopen': row('Y', 'Y', 'N', 'S', 'N'),
  'exception.bulk': row('Y', 'Y', 'N', 'N', 'N'),
  'return.create': row('Y', 'Y', 'Y', 'N', 'N'),
  'return.review': row('Y', 'Y', 'N', 'N', 'N'),
  'return.receive_inspect': row('Y', 'Y', 'Y', 'N', 'N'),
  'return.cancel': row('Y', 'Y', 'S', 'N', 'N'),
  'return.resolution.record': row('Y', 'Y', 'N', 'Y', 'N'),
  'return.read': row('Y', 'Y', 'Y', 'Y', 'Y'),
  'cod.read': row('Y', 'S', 'N', 'Y', 'N'),
  'cod.statement.import': row('Y', 'N', 'N', 'Y', 'N'),
  'cod.fee_agreement.manage': row('Y', 'N', 'N', 'Y', 'N'),
  'cod.match.manage': row('Y', 'N', 'N', 'Y', 'N'),
  'cod.adjustment.create': row('Y', 'N', 'N', 'Y', 'N'),
  'cod.batch.submit': row('Y', 'N', 'N', 'Y', 'N'),
  'cod.batch.approve': row('S', 'N', 'N', 'S', 'N'),
  'cod.batch.finalize': row('Y', 'N', 'N', 'Y', 'N'),
  'jobs.read': row('Y', 'Y', 'N', 'N', 'N'),
  'jobs.retry': row('Y', 'Y', 'N', 'N', 'N'),
  'jobs.discard': row('Y', 'Y', 'N', 'N', 'N'),
  'report.read': row('Y', 'Y', 'N', 'S', 'Y'),
  'export.create': row('Y', 'Y', 'N', 'S', 'N'),
  'data_subject.request.execute': row('Y', 'N', 'N', 'N', 'N'),
} as const satisfies Record<string, Row>;

export type PermissionKey = keyof typeof PERMISSION_MATRIX;

export const PERMISSION_KEYS = Object.keys(PERMISSION_MATRIX) as PermissionKey[];

export function grantFor(role: Role, permission: PermissionKey): Grant {
  return PERMISSION_MATRIX[permission][role];
}

/** True when the role may reach the route at all (`Y` or `S`). Scope is applied by the service. */
export function canReach(role: Role, permission: PermissionKey): boolean {
  return grantFor(role, permission) !== 'N';
}
