import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';

export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;
export { Prisma };

export interface DbSessionTimeouts {
  statementMs: number;
  lockMs: number;
  idleInTransactionMs: number;
}

/**
 * E-1: every pooled connection starts with these PostgreSQL settings, so a stuck statement, a
 * long lock wait or a forgotten open transaction ends with an error instead of holding a
 * connection (and its locks) indefinitely.
 */
export function sessionOptions(timeouts: DbSessionTimeouts): string {
  const ms = (value: number) => Math.max(0, Math.trunc(value));
  return [
    `-c statement_timeout=${ms(timeouts.statementMs)}`,
    `-c lock_timeout=${ms(timeouts.lockMs)}`,
    `-c idle_in_transaction_session_timeout=${ms(timeouts.idleInTransactionMs)}`,
  ].join(' ');
}

/**
 * The worker's database role (docs/06 §2, DR-039). It holds the API role's table rights minus the
 * identity tables (users, sessions, password resets, invitations). A worker that connects as the
 * API login switches to it at session start, so its rights can only narrow; a worker given its own
 * `ob_worker` login is unaffected.
 */
export const WORKER_DB_ROLE = 'ob_worker';

export function createDb(
  databaseUrl: string,
  options: { timeouts?: DbSessionTimeouts; max?: number; role?: typeof WORKER_DB_ROLE } = {},
): Db {
  const settings = [
    ...(options.timeouts ? [sessionOptions(options.timeouts)] : []),
    ...(options.role ? [`-c role=${options.role}`] : []),
  ];
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    max: options.max ?? 10,
    ...(settings.length > 0 ? { options: settings.join(' ') } : {}),
  });
  return new PrismaClient({ adapter });
}

/** True when a raw PostgreSQL error raised by our triggers carries the given marker. */
export function isDbError(error: unknown, marker: string): boolean {
  const text = error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : '';
  return text.includes(marker);
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
