import { z } from 'zod';
import { sha256Hex } from '../infra/crypto.js';
import { Prisma, isUniqueViolation, type Db, type Tx } from '../infra/db.js';
import { AppError, problems } from './problem.js';

const KEY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * An unfinished claim older than this is treated as abandoned, and the key can be claimed again.
 * This is safe because the stored response commits in the same transaction as the business write
 * (see `IdempotencyRecorder`). An unfinished claim therefore means the write never committed. The
 * lease is well above the 30 s HTTP request timeout (`SERVER_TIMEOUTS`).
 */
export const IN_FLIGHT_LEASE_MS = 2 * 60 * 1000;

const KeySchema = z.uuid();

const inFlight = () =>
  problems.duplicate('A request with this Idempotency-Key is still being processed.');

/**
 * Stores the response of an idempotent request. Call `record` inside the transaction that makes the
 * change, so the stored response and the change commit or roll back together.
 */
export interface IdempotencyRecorder {
  record(tx: Tx, body: unknown): Promise<void>;
  readonly recorded: boolean;
}

export interface IdempotencyClaim {
  replay?: { status: number; body: unknown };
  recorder?: IdempotencyRecorder;
  /** Fallback for a handler that did not record inside its transaction (not atomic). */
  recordOutside?: (body: unknown) => Promise<void>;
  /** Frees the key after a failed request, unless a response was committed. */
  release?: () => Promise<void>;
}

/**
 * `Idempotency-Key` handling (docs/07 §1, SEC-035, T-039). Keys are scoped (scope, user, key) where
 * scope is the workspace or, before a workspace exists, the user.
 * - Same key and same request: the stored response is replayed.
 * - Same key and different request: 422 `IDEMPOTENCY_KEY_REUSED`.
 * - Request still in flight: 409 `DUPLICATE`.
 * - Claim abandoned for longer than `IN_FLIGHT_LEASE_MS`: claimed again.
 * Only successful responses are stored; failures release the key.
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
    status: number;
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
  // The claim time identifies this request's claim: completion and release only touch that claim.
  const claimedAt = args.now;

  const existing = await db.idempotencyKey.findUnique({ where: { scopeId_userId_key: id } });
  if (existing && existing.expiresAt <= args.now) {
    await db.idempotencyKey.deleteMany({ where: { ...id, expiresAt: { lte: args.now } } });
  } else if (existing) {
    if (existing.requestHash !== requestHash) throw problems.idempotencyReused();
    if (existing.responseStatus !== null) {
      return { replay: { status: existing.responseStatus, body: existing.responseBody } };
    }
    if (existing.createdAt.getTime() > args.now.getTime() - IN_FLIGHT_LEASE_MS) throw inFlight();
    const taken = await db.idempotencyKey.updateMany({
      where: { ...id, responseStatus: null, createdAt: existing.createdAt },
      data: { createdAt: claimedAt },
    });
    if (taken.count !== 1) throw inFlight();
    return claimFor(db, id, claimedAt, args.status);
  }

  try {
    await db.idempotencyKey.create({
      data: {
        ...id,
        requestHash,
        createdAt: claimedAt,
        expiresAt: new Date(args.now.getTime() + KEY_TTL_MS),
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw inFlight();
    throw error;
  }
  return claimFor(db, id, claimedAt, args.status);
}

function claimFor(
  db: Db,
  id: { scopeId: string; userId: string; key: string },
  claimedAt: Date,
  status: number,
): IdempotencyClaim {
  const ours = { ...id, responseStatus: null, createdAt: claimedAt };
  const store = async (client: Db | Tx, body: unknown) => {
    const done = await client.idempotencyKey.updateMany({
      where: ours,
      data: {
        responseStatus: status,
        responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
    // Another request took over this key after our lease ran out: roll this write back.
    if (done.count !== 1) throw inFlight();
  };
  let recorded = false;
  return {
    recorder: {
      async record(tx, body) {
        await store(tx, body);
        recorded = true;
      },
      get recorded() {
        return recorded;
      },
    },
    recordOutside: (body) => store(db, body),
    release: async () => {
      await db.idempotencyKey.deleteMany({ where: ours });
    },
  };
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
