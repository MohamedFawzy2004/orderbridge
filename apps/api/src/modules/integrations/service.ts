import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  WEBHOOK_SECRET_GRACE_HOURS,
  type ConnectWooCommerceRequest,
  type InboxEntry,
  type InboxListQuery,
  type Integration,
  type RotateIntegrationSecretsRequest,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import { isUniqueViolation, type Db, type Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { enqueueJobInTx } from '../jobs/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { openSecret, sealSecret, type IntegrationKeys } from '../../infra/secret-box.js';
import { UnsafeUrlError, checkStoreTarget, systemResolver, type Resolver } from './ssrf.js';
import {
  WooClient,
  WooHttpError,
  pinnedTransport,
  type Transport,
  type WooCredentials,
} from './woo-client.js';

/**
 * Store connections (FR-045, FR-047 on demand, FR-049; docs/07 §3.8). Every network call to the
 * store happens before the transaction that records its result, never while holding row locks.
 */

export const BACKFILL_JOB = 'integration.backfill';
export const PROCESS_INBOX_JOB = 'integration.process_inbox';
/** First backfill reaches this far back (DR-054). */
export const INITIAL_BACKFILL_DAYS = 30;

export interface IntegrationNet {
  resolve: Resolver;
  transport: Transport;
}

export const defaultIntegrationNet: IntegrationNet = {
  resolve: systemResolver,
  transport: pinnedTransport,
};

type SecretKind = 'CONSUMER_KEY' | 'CONSUMER_SECRET' | 'WEBHOOK_SECRET';
const uuid = z.uuid();
const GRACE_MS = WEBHOOK_SECRET_GRACE_HOURS * 3_600_000;

export function integrationKeys(deps: Deps): IntegrationKeys {
  const keys = deps.config.integrations.keys;
  if (!keys) {
    throw new AppError(
      503,
      'UNAVAILABLE',
      'Store connections are not configured',
      'This server has no integration encryption key, so store credentials cannot be stored. Ask the administrator to set INTEGRATION_ENCRYPTION_KEY.',
    );
  }
  return keys;
}

function urlProblem(error: UnsafeUrlError): AppError {
  return problems.validation([{ pointer: '/storeUrl', code: error.code, message: error.message }]);
}

/** Maps a failed test call to a field error the owner can act on. */
function testProblem(error: unknown, keyPointer: string): AppError {
  if (error instanceof WooHttpError) {
    if (error.kind === 'CREDENTIAL') {
      return problems.validation([
        {
          pointer: keyPointer,
          code: 'CREDENTIALS_REJECTED',
          message:
            'The store refused these REST API keys. Create a key with Read access in WooCommerce → Settings → Advanced → REST API.',
        },
      ]);
    }
    if (error.kind === 'NOT_FOUND') {
      return problems.validation([
        {
          pointer: '/storeUrl',
          code: 'NOT_WOOCOMMERCE',
          message: 'No WooCommerce REST API answered at this address.',
        },
      ]);
    }
    return problems.validation([
      {
        pointer: '/storeUrl',
        code: 'STORE_UNREACHABLE',
        message: `The store could not be checked: ${error.message}`,
      },
    ]);
  }
  throw error;
}

export interface InboxCursor {
  r: string;
  i: string;
}

export class IntegrationService {
  private readonly net: IntegrationNet;

  constructor(
    private readonly deps: Deps,
    net?: IntegrationNet,
  ) {
    this.net = net ?? deps.integrationNet ?? defaultIntegrationNet;
  }

  webhookUrl(publicId: string): string {
    return `${this.deps.config.publicAppUrl.replace(/\/$/, '')}/api/v1/webhooks/woocommerce/${publicId}`;
  }

  private async testCall(storeUrl: string, credentials: WooCredentials, keyPointer: string) {
    let target;
    try {
      target = await checkStoreTarget(
        storeUrl,
        this.deps.config.integrations.devAllowedOrigins,
        this.net.resolve,
      );
    } catch (error) {
      if (error instanceof UnsafeUrlError) throw urlProblem(error);
      throw error;
    }
    try {
      await new WooClient(target, credentials, this.net.transport, this.deps.now).testAccess();
    } catch (error) {
      throw testProblem(error, keyPointer);
    }
    return target;
  }

  private async load(db: Db | Tx, workspaceId: string, integrationId: string) {
    if (!uuid.safeParse(integrationId).success) throw problems.notFound();
    const row = await db.integration.findFirst({ where: { id: integrationId, workspaceId } });
    if (!row) throw problems.notFound();
    return row;
  }

  private async view(db: Db | Tx, rows: Awaited<ReturnType<IntegrationService['load']>>[]) {
    const ids = rows.map((row) => row.id);
    const since = new Date(this.deps.now().getTime() - 7 * 86_400_000);
    const [secrets, counts] = await Promise.all([
      db.integrationSecret.findMany({
        where: { integrationId: { in: ids } },
        select: { integrationId: true, kind: true, rotatedAt: true },
      }),
      db.webhookInbox.groupBy({
        by: ['integrationId', 'status'],
        where: { integrationId: { in: ids }, receivedAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    const now = this.deps.now().getTime();
    return rows.map((row): Integration => {
      const own = secrets.filter((secret) => secret.integrationId === row.id);
      const current = (kind: SecretKind) =>
        own.some((secret) => secret.kind === kind && secret.rotatedAt === null);
      const graceEnds = own
        .filter((secret) => secret.kind === 'WEBHOOK_SECRET' && secret.rotatedAt)
        .map((secret) => (secret.rotatedAt as Date).getTime() + GRACE_MS)
        .filter((end) => end > now)
        .sort((a, b) => b - a)[0];
      const count = (...statuses: string[]) =>
        counts
          .filter((c) => c.integrationId === row.id && statuses.includes(c.status))
          .reduce((sum, c) => sum + c._count._all, 0);
      return {
        id: row.id,
        kind: 'WOOCOMMERCE',
        name: row.name,
        storeUrl: row.storeUrl,
        status: row.status,
        webhookUrl: this.webhookUrl(row.publicId),
        credentialsSet: {
          restApiKeys: current('CONSUMER_KEY') && current('CONSUMER_SECRET'),
          webhookSecret: current('WEBHOOK_SECRET'),
        },
        previousWebhookSecretValidUntil: graceEnds ? new Date(graceEnds).toISOString() : null,
        lastWebhookAt: row.lastWebhookAt?.toISOString() ?? null,
        lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
        lastSyncError: row.lastSyncError,
        lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
        consecutiveFailures: row.consecutiveFailures,
        inbox: {
          received: count(
            'RECEIVED',
            'PROCESSED',
            'IGNORED',
            'IGNORED_STALE',
            'CONFLICT',
            'QUARANTINED',
          ),
          processed: count('PROCESSED'),
          ignored: count('IGNORED', 'IGNORED_STALE'),
          conflict: count('CONFLICT'),
          quarantined: count('QUARANTINED'),
        },
        version: row.version,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  private async insertSecret(
    tx: Tx,
    keys: IntegrationKeys,
    ids: { workspaceId: string; integrationId: string },
    kind: SecretKind,
    plaintext: string,
    now: Date,
  ) {
    const sealed = sealSecret(keys, { ...ids, kind }, plaintext);
    await tx.integrationSecret.create({
      data: {
        ...ids,
        kind,
        ciphertext: sealed.ciphertext,
        keyVersion: sealed.keyVersion,
        createdAt: now,
      },
    });
  }

  async list(membership: MembershipContext): Promise<Integration[]> {
    const rows = await this.deps.db.integration.findMany({
      where: { workspaceId: membership.workspaceId },
      orderBy: { createdAt: 'asc' },
    });
    return this.view(this.deps.db, rows);
  }

  async get(membership: MembershipContext, integrationId: string): Promise<Integration> {
    const row = await this.load(this.deps.db, membership.workspaceId, integrationId);
    const [view] = await this.view(this.deps.db, [row]);
    return view as Integration;
  }

  async connect(
    membership: MembershipContext,
    auth: AuthContext,
    input: ConnectWooCommerceRequest,
    meta: Meta,
    inTx?: InTx<Integration>,
  ): Promise<Integration> {
    const keys = integrationKeys(this.deps);
    const target = await this.testCall(
      input.storeUrl,
      { consumerKey: input.consumerKey, consumerSecret: input.consumerSecret },
      '/consumerKey',
    );
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'integration.manage');
        const integrationId = uuidv7(now.getTime());
        const row = await tx.integration.create({
          data: {
            id: integrationId,
            workspaceId,
            kind: 'WOOCOMMERCE',
            publicId: randomBytes(24).toString('base64url'),
            name: input.name,
            storeUrl: target.origin,
            status: 'ACTIVE',
            lastTestedAt: now,
            createdByUserId: auth.user.id,
            createdAt: now,
          },
        });
        const ids = { workspaceId, integrationId };
        await this.insertSecret(tx, keys, ids, 'CONSUMER_KEY', input.consumerKey, now);
        await this.insertSecret(tx, keys, ids, 'CONSUMER_SECRET', input.consumerSecret, now);
        await this.insertSecret(tx, keys, ids, 'WEBHOOK_SECRET', input.webhookSecret, now);
        await tx.syncCursor.create({
          data: {
            ...ids,
            resource: 'orders',
            cursorValue: new Date(now.getTime() - INITIAL_BACKFILL_DAYS * 86_400_000),
          },
        });
        await enqueueJobInTx(tx, {
          workspaceId,
          type: BACKFILL_JOB,
          payload: { integrationId },
          idempotencyKey: `backfill:${integrationId}`,
          now,
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'integration.connected',
          target: { type: 'integration', id: integrationId },
          summary: {
            kind: 'WOOCOMMERCE',
            storeUrl: target.origin,
            devException: target.devException,
          },
          ...meta,
        });
        const [view] = await this.view(tx, [row]);
        await inTx?.(tx, view as Integration);
        return view as Integration;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw problems.duplicate('This store is already connected to the workspace.');
      }
      throw error;
    }
  }

  async rotate(
    membership: MembershipContext,
    auth: AuthContext,
    integrationId: string,
    input: RotateIntegrationSecretsRequest,
    meta: Meta,
    inTx?: InTx<Integration>,
  ): Promise<Integration> {
    const keys = integrationKeys(this.deps);
    const workspaceId = membership.workspaceId;
    const existing = await this.load(this.deps.db, workspaceId, integrationId);
    if (existing.version !== input.expectedVersion) throw problems.versionConflict();
    const restKeys =
      input.consumerKey && input.consumerSecret
        ? { consumerKey: input.consumerKey, consumerSecret: input.consumerSecret }
        : null;
    // New REST keys are tested before anything is stored (FR-045).
    if (restKeys) await this.testCall(existing.storeUrl, restKeys, '/consumerKey');
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'integration.manage');
      await tx.$queryRaw`
        SELECT "id" FROM "integrations"
         WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${integrationId}::uuid FOR UPDATE`;
      const row = await this.load(tx, workspaceId, integrationId);
      if (row.version !== input.expectedVersion) throw problems.versionConflict();
      const ids = { workspaceId, integrationId };
      const replace = async (kind: SecretKind, value: string) => {
        await tx.integrationSecret.updateMany({
          where: { integrationId, kind, rotatedAt: null },
          data: { rotatedAt: now },
        });
        await this.insertSecret(tx, keys, ids, kind, value, now);
      };
      if (restKeys) {
        await replace('CONSUMER_KEY', restKeys.consumerKey);
        await replace('CONSUMER_SECRET', restKeys.consumerSecret);
      }
      if (input.webhookSecret) await replace('WEBHOOK_SECRET', input.webhookSecret);
      const updated = await tx.integration.update({
        where: { id: integrationId },
        data: {
          version: { increment: 1 },
          // The failure count stays until a sync succeeds, which also clears SYNC_FAILURE.
          ...(restKeys ? { status: 'ACTIVE', lastTestedAt: now } : {}),
        },
      });
      // New keys were just tested: sync now rather than at the next scheduled run.
      if (restKeys) {
        await enqueueJobInTx(tx, {
          workspaceId,
          type: BACKFILL_JOB,
          payload: { integrationId },
          idempotencyKey: `backfill:${integrationId}`,
          now,
        });
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'integration.secrets_rotated',
        target: { type: 'integration', id: integrationId },
        summary: {
          restApiKeys: Boolean(restKeys),
          webhookSecret: Boolean(input.webhookSecret),
          statusBefore: row.status,
          statusAfter: updated.status,
        },
        ...meta,
      });
      const [view] = await this.view(tx, [updated]);
      await inTx?.(tx, view as Integration);
      return view as Integration;
    });
  }

  async disable(
    membership: MembershipContext,
    auth: AuthContext,
    integrationId: string,
    expectedVersion: number,
    meta: Meta,
    inTx?: InTx<Integration>,
  ): Promise<Integration> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'integration.manage');
      const row = await this.load(tx, workspaceId, integrationId);
      if (row.status === 'DISABLED') {
        throw problems.illegalTransition('This connection is already disabled.', row.status, []);
      }
      const updated = await tx.integration.updateMany({
        where: { id: integrationId, workspaceId, version: expectedVersion },
        data: { status: 'DISABLED', version: { increment: 1 } },
      });
      if (updated.count !== 1) throw problems.versionConflict();
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'integration.disabled',
        target: { type: 'integration', id: integrationId },
        summary: { statusBefore: row.status },
        ...meta,
      });
      const [view] = await this.view(tx, [await this.load(tx, workspaceId, integrationId)]);
      await inTx?.(tx, view as Integration);
      return view as Integration;
    });
  }

  async requestSync(
    membership: MembershipContext,
    auth: AuthContext,
    integrationId: string,
    meta: Meta,
    inTx?: InTx<{ jobId: string; alreadyQueued: boolean }>,
  ): Promise<{ jobId: string; alreadyQueued: boolean }> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'integration.manage');
      const row = await this.load(tx, workspaceId, integrationId);
      if (row.status !== 'ACTIVE') {
        throw problems.illegalTransition(
          row.status === 'DISABLED'
            ? 'This connection is disabled.'
            : 'The store refused the REST API keys. Replace them before syncing.',
          row.status,
          [],
        );
      }
      const job = await enqueueJobInTx(tx, {
        workspaceId,
        type: BACKFILL_JOB,
        payload: { integrationId },
        idempotencyKey: `backfill:${integrationId}`,
        now: this.deps.now(),
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'integration.sync_requested',
        target: { type: 'integration', id: integrationId },
        summary: { alreadyQueued: !job.created },
        ...meta,
      });
      const result = { jobId: job.id, alreadyQueued: !job.created };
      await inTx?.(tx, result);
      return result;
    });
  }

  private signCursor(payload: InboxCursor): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `inbox-cursor:${body}`)}`;
  }

  private readCursor(cursor: string): InboxCursor {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.deps.config.sessionSecret, `inbox-cursor:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as InboxCursor;
    if (
      typeof parsed.r !== 'string' ||
      Number.isNaN(Date.parse(parsed.r)) ||
      !uuid.safeParse(parsed.i).success
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return parsed;
  }

  async inbox(
    membership: MembershipContext,
    integrationId: string,
    query: InboxListQuery,
  ): Promise<{
    data: InboxEntry[];
    page: { nextCursor: string | null; hasMore: boolean; limit: number };
  }> {
    const row = await this.load(this.deps.db, membership.workspaceId, integrationId);
    const cursor = query.cursor ? this.readCursor(query.cursor) : null;
    const rows = await this.deps.db.webhookInbox.findMany({
      where: {
        workspaceId: membership.workspaceId,
        integrationId: row.id,
        ...(query.status ? { status: query.status } : {}),
        ...(cursor
          ? {
              OR: [
                { receivedAt: { lt: new Date(cursor.r) } },
                { receivedAt: new Date(cursor.r), id: { lt: cursor.i } },
              ],
            }
          : {}),
      },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: {
        id: true,
        channel: true,
        topic: true,
        resourceId: true,
        deliveryId: true,
        status: true,
        reason: true,
        attempts: true,
        receivedAt: true,
        processedAt: true,
        orderId: true,
      },
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      data: page.map((entry) => ({
        ...entry,
        receivedAt: entry.receivedAt.toISOString(),
        processedAt: entry.processedAt?.toISOString() ?? null,
      })),
      page: {
        nextCursor:
          hasMore && last
            ? this.signCursor({ r: last.receivedAt.toISOString(), i: last.id })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }
}

/** Decrypts the current secret of one kind (worker and webhook use). */
export async function currentSecret(
  db: Db | Tx,
  keys: IntegrationKeys,
  ids: { workspaceId: string; integrationId: string },
  kind: SecretKind,
): Promise<string | null> {
  const row = await db.integrationSecret.findFirst({
    where: {
      integrationId: ids.integrationId,
      workspaceId: ids.workspaceId,
      kind,
      rotatedAt: null,
    },
    select: { ciphertext: true },
  });
  return row ? openSecret(keys, { ...ids, kind }, row.ciphertext) : null;
}

/** The webhook secrets that verify now: the current one and any rotated inside the grace window. */
export async function verifyingWebhookSecrets(
  db: Db | Tx,
  keys: IntegrationKeys,
  ids: { workspaceId: string; integrationId: string },
  now: Date,
): Promise<{ secret: string; key: 'CURRENT' | 'PREVIOUS' }[]> {
  const rows = await db.integrationSecret.findMany({
    where: {
      integrationId: ids.integrationId,
      workspaceId: ids.workspaceId,
      kind: 'WEBHOOK_SECRET',
      OR: [{ rotatedAt: null }, { rotatedAt: { gt: new Date(now.getTime() - GRACE_MS) } }],
    },
    orderBy: [{ createdAt: 'desc' }],
    select: { ciphertext: true, rotatedAt: true },
  });
  return rows.map((row) => ({
    secret: openSecret(keys, { ...ids, kind: 'WEBHOOK_SECRET' }, row.ciphertext),
    key: row.rotatedAt === null ? 'CURRENT' : 'PREVIOUS',
  }));
}
