import {
  REOPEN_WINDOW_DAYS,
  type ExceptionCategory,
  type ExceptionCommand,
  type ExceptionSeverity,
  type ExceptionStatus,
  type Role,
} from '@orderbridge/contracts';

/**
 * Who may do what to an exception (docs/02 §6.3 E1–E11, §5 matrix, DR-037, DR-043). Pure: the
 * service calls it with the locked row, and the detail endpoint uses it to say which buttons apply.
 */

/** OWNER and OPERATIONS_MANAGER manage every category; FINANCE manages `COD` only. */
export function canManage(role: Role, category: ExceptionCategory): boolean {
  if (role === 'OWNER' || role === 'OPERATIONS_MANAGER') return true;
  return role === 'FINANCE' && category === 'COD';
}

/** Roles that may be the assignee of an exception in this category (FR-025). */
export function assignableRoles(category: ExceptionCategory): readonly Role[] {
  return category === 'COD'
    ? ['OWNER', 'OPERATIONS_MANAGER', 'FINANCE']
    : ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT'];
}

/** Whether `actorRole` may hand an exception of `category` to a member with `targetRole`. */
export function mayAssignTo(
  actorRole: Role,
  category: ExceptionCategory,
  targetRole: Role,
): boolean {
  if (!assignableRoles(category).includes(targetRole)) return false;
  // FINANCE assigns COD exceptions to FINANCE or OWNER members only (FR-025).
  if (actorRole === 'FINANCE') return targetRole === 'FINANCE' || targetRole === 'OWNER';
  return true;
}

/** Roles that can see exceptions of a category at all (FINANCE: COD only). */
export function canSee(role: Role, category: ExceptionCategory): boolean {
  return role !== 'FINANCE' || category === 'COD';
}

export interface CommandContext {
  role: Role;
  userId: string;
  status: ExceptionStatus;
  category: ExceptionCategory;
  severity: ExceptionSeverity;
  assigneeUserId: string | null;
  closedAt: Date | null;
  snoozed: boolean;
  now: Date;
}

const SEVERITY_RANK: Record<ExceptionSeverity, number> = { S1: 1, S2: 2, S3: 3, S4: 4 };

/** True when `to` is more severe than `from` (S1 is the most severe). */
export function isRaise(from: ExceptionSeverity, to: ExceptionSeverity): boolean {
  return SEVERITY_RANK[to] < SEVERITY_RANK[from];
}

export function withinReopenWindow(closedAt: Date | null, now: Date): boolean {
  return closedAt !== null && now.getTime() - closedAt.getTime() <= REOPEN_WINDOW_DAYS * 86_400_000;
}

/** The commands the caller may run now. The service re-checks each one under the row lock. */
export function allowedCommands(ctx: CommandContext): ExceptionCommand[] {
  const manage = canManage(ctx.role, ctx.category);
  const isAssignee = ctx.assigneeUserId !== null && ctx.assigneeUserId === ctx.userId;
  const works = manage || isAssignee;
  const mayHold = assignableRoles(ctx.category).includes(ctx.role);
  const out: ExceptionCommand[] = [];
  switch (ctx.status) {
    case 'OPEN':
      if (mayHold && (manage || ctx.role === 'SUPPORT_AGENT')) out.push('claim');
      if (manage) out.push('assign', 'resolve', 'escalate');
      if (manage) out.push(ctx.snoozed ? 'unsnooze' : 'snooze');
      break;
    case 'ASSIGNED':
      if (manage) out.push('assign', 'unassign');
      if (!isAssignee && mayHold && manage) out.push('claim');
      if (works) out.push('start', ctx.snoozed ? 'unsnooze' : 'snooze');
      if (manage) out.push('resolve', 'escalate');
      break;
    case 'IN_PROGRESS':
      if (works) out.push('wait', 'resolve');
      if (manage) out.push('escalate');
      break;
    case 'WAITING_EXTERNAL':
      if (works) out.push('resume', 'resolve');
      if (manage) out.push('escalate');
      break;
    case 'RESOLVED':
      if (manage) out.push('close', 'reopen');
      break;
    case 'CLOSED':
      if (manage && withinReopenWindow(ctx.closedAt, ctx.now)) out.push('reopen');
      break;
  }
  const noteRole =
    ctx.role === 'OWNER' ||
    ctx.role === 'OPERATIONS_MANAGER' ||
    ctx.role === 'SUPPORT_AGENT' ||
    (ctx.role === 'FINANCE' && ctx.category === 'COD');
  if (noteRole) out.push('addNote');
  if (ctx.severity === 'S1') return out.filter((command) => command !== 'escalate');
  return out;
}
