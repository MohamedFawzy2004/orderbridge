import {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditEvent,
  type AuditListQuery,
  type Role,
} from '@orderbridge/contracts';
import { hmacBase64Url, safeEqual, sha256Hex } from '../../infra/crypto.js';
import type { Db, Prisma, Tx } from '../../infra/db.js';
import { AppError } from '../../http/problem.js';

export type AuditActor =
  { type: 'USER'; userId: string } | { type: 'ANONYMOUS' } | { type: 'SYSTEM' };

export type SummaryValue = string | number | boolean | null;

export interface AuditInput {
  workspaceId?: string | null;
  actor: AuditActor;
  action: AuditAction;
  target?: { type: string; id: string };
  requestId?: string;
  ipHash?: string;
  summary?: Record<string, SummaryValue>;
}

/** Keys that must never reach the audit table in clear text (SEC-020, SEC-021). */
const FORBIDDEN_SUMMARY_KEY = /email|password|token|secret|cookie|phone|address|signature/i;

export function redactSummary(
  summary: Record<string, SummaryValue> = {},
): Record<string, SummaryValue> {
  const out: Record<string, SummaryValue> = {};
  for (const [key, value] of Object.entries(summary)) {
    out[key] = FORBIDDEN_SUMMARY_KEY.test(key) && !key.endsWith('Hash') ? '[REDACTED]' : value;
  }
  return out;
}

/** Appends one audit row. Call inside the same transaction as the change it records. */
export async function recordAudit(db: Db | Tx, input: AuditInput): Promise<void> {
  await db.auditEvent.create({
    data: {
      workspaceId: input.workspaceId ?? null,
      actorType: input.actor.type,
      actorUserId: input.actor.type === 'USER' ? input.actor.userId : null,
      action: input.action,
      category: AUDIT_ACTIONS[input.action],
      targetType: input.target?.type ?? null,
      targetId: input.target?.id ?? null,
      requestId: input.requestId ?? null,
      ipHash: input.ipHash ?? null,
      summaryJson: redactSummary(input.summary) as Prisma.InputJsonValue,
    },
  });
}

interface CursorPayload {
  o: string;
  i: string;
  f: string;
}

function encodeCursor(secret: Buffer, payload: CursorPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmacBase64Url(secret, `audit-cursor:${body}`)}`;
}

function decodeCursor(secret: Buffer, cursor: string): CursorPayload {
  const [body, signature] = cursor.split('.');
  if (!body || !signature || !safeEqual(signature, hmacBase64Url(secret, `audit-cursor:${body}`))) {
    throw new AppError(400, 'MALFORMED_REQUEST', 'Malformed request', 'The cursor is not valid.');
  }
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CursorPayload;
}

/**
 * Scoped `audit.read` (docs/02 §5): OWNER all events; OPERATIONS_MANAGER operational categories;
 * FINANCE financial categories; SUPPORT_AGENT own actions. VIEWER never reaches this function.
 */
export async function listAuditEvents(
  db: Db,
  secret: Buffer,
  args: { workspaceId: string; role: Role; userId: string; query: AuditListQuery },
): Promise<{
  data: AuditEvent[];
  page: { nextCursor: string | null; hasMore: boolean; limit: number };
}> {
  const { query } = args;
  const filterHash = sha256Hex(
    JSON.stringify([
      query.actorUserId,
      query.action,
      query.targetType,
      query.targetId,
      query.from,
      query.to,
    ]),
  ).slice(0, 16);

  const scope: Prisma.AuditEventWhereInput =
    args.role === 'OWNER'
      ? {}
      : args.role === 'OPERATIONS_MANAGER'
        ? { category: 'operations' }
        : args.role === 'FINANCE'
          ? { category: 'financial' }
          : { actorUserId: args.userId };

  const where: Prisma.AuditEventWhereInput = {
    AND: [
      { workspaceId: args.workspaceId },
      scope,
      query.actorUserId ? { actorUserId: query.actorUserId } : {},
      query.action ? { action: query.action } : {},
      query.targetType ? { targetType: query.targetType } : {},
      query.targetId ? { targetId: query.targetId } : {},
      query.from ? { occurredAt: { gte: new Date(query.from) } } : {},
      query.to ? { occurredAt: { lt: new Date(query.to) } } : {},
    ],
  };

  if (query.cursor) {
    const cursor = decodeCursor(secret, query.cursor);
    if (cursor.f !== filterHash) {
      throw new AppError(
        400,
        'CURSOR_FILTER_MISMATCH',
        'Cursor does not match filters',
        'Start again from the first page.',
      );
    }
    const at = new Date(cursor.o);
    (where.AND as Prisma.AuditEventWhereInput[]).push({
      OR: [{ occurredAt: { lt: at } }, { occurredAt: at, id: { lt: cursor.i } }],
    });
  }

  const rows = await db.auditEvent.findMany({
    where,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    include: { actorUser: { select: { displayName: true } } },
  });

  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      actorType: row.actorType,
      actorUserId: row.actorUserId,
      actorDisplayName: row.actorUser?.displayName ?? null,
      action: row.action,
      category: row.category as AuditEvent['category'],
      targetType: row.targetType,
      targetId: row.targetId,
      requestId: row.requestId,
      summary: (row.summaryJson ?? {}) as Record<string, unknown>,
    })),
    page: {
      nextCursor:
        hasMore && last
          ? encodeCursor(secret, { o: last.occurredAt.toISOString(), i: last.id, f: filterHash })
          : null,
      hasMore,
      limit: query.limit,
    },
  };
}
