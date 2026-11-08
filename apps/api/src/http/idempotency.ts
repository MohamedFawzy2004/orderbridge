import { z } from 'zod';
import { sha256Hex } from '../infra/crypto.js';
import { Prisma, isUniqueViolation, type Db } from '../infra/db.js';
import { AppError, problems } from './problem.js';

const KEY_TTL_MS = 24 * 60 * 60 * 1000;
const KeySchema = z.uuid();

export interface IdempotencyClaim {
  replay?: { status: number; body: unknown };
  complete?: (status: number, body: unknown) => Promise<void>;
  release?: () => Promise<void>;
}

/**
 * `Idempotency-Key` handling (docs/07 §1, SEC-035, T-039). Keys are scoped (scope, user, key) where
 * scope is the workspace or, before a workspace exists, the user. Same key + same request replays
 * the stored response; same key + different request → 422 `IDEMPOTENCY_KEY_REUSED`; a request
 * still in flight → 409 `DUPLICATE`. Only successful responses are stored; failures release the key.
 */
export async function claimIdempotencyKey(
  db: Db,
  args: {
    rawKey: string | undefined;
    scopeId: string;
    userId: string;
    method: string;
    path: string;
    body: unknown;
    now: Date;
  },
): Promise<IdempotencyClaim> {
  const parsed = KeySchema.safeParse(args.rawKey);
  if (!parsed.success) {
    throw problems.validation([
      {
        pointer: '/headers/idempotency-key',
        code: 'REQUIRED',
        message: 'Send an Idempotency-Key header containing a UUID.',
      },
    ]);
  }
  const key = parsed.data;
  const requestHash = sha256Hex(
    `${args.method} ${args.path}\n${JSON.stringify(args.body ?? null)}`,
  );
  const id = { scopeId: args.scopeId, userId: args.userId, key };

  const existing = await db.idempotencyKey.findUnique({ where: { scopeId_userId_key: id } });
  if (existing && existing.expiresAt <= args.now) {
    await db.idempotencyKey.deleteMany({ where: { ...id, expiresAt: { lte: args.now } } });
  } else if (existing) {
    if (existing.requestHash !== requestHash) throw problems.idempotencyReused();
    if (existing.responseStatus === null)
      throw problems.duplicate('A request with this Idempotency-Key is still being processed.');
    return { replay: { status: existing.responseStatus, body: existing.responseBody } };
  }

  try {
    await db.idempotencyKey.create({
      data: { ...id, requestHash, expiresAt: new Date(args.now.getTime() + KEY_TTL_MS) },
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw problems.duplicate('A request with this Idempotency-Key is still being processed.');
    throw error;
  }

  return {
    complete: async (status, body) => {
      await db.idempotencyKey.update({
        where: { scopeId_userId_key: id },
        data: {
          responseStatus: status,
          responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        },
      });
    },
    release: async () => {
      await db.idempotencyKey.deleteMany({ where: { ...id, responseStatus: null } });
    },
  };
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
