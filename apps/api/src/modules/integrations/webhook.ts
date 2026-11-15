import { createHash, createHmac } from 'node:crypto';
import type { Deps } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { pseudonymize, safeEqual } from '../../infra/crypto.js';
import type { Prisma } from '../../infra/db.js';
import { enqueueJobInTx } from '../jobs/index.js';
import { PROCESS_INBOX_JOB, integrationKeys, verifyingWebhookSecrets } from './service.js';
import { parseWooGmt } from './woo-order.js';

/**
 * WooCommerce webhook receiver (FR-046, docs/08 §3 steps 1–5, SEC-015, SEC-016).
 *
 * The integration is identified only by the random public ID in the path; nothing in the payload is
 * trusted for tenancy. The body is verified as raw bytes (base64 HMAC-SHA256, constant-time compare)
 * against the current secret and any secret rotated inside the grace window. Only then is it parsed
 * and stored, together with its processing job, in one transaction; the reply comes after commit.
 */

export const WEBHOOK_MAX_BYTES = 1024 * 1024;
const PUBLIC_ID = /^[A-Za-z0-9_-]{32,64}$/;
const TOPIC = /^[a-z_]{1,32}\.[a-z_]{1,32}$/;
/** WooCommerce's delivery check: a form body `webhook_id=<n>` (docs/08 RL-03; INT-WOO-V01 checks). */
const PING = /^webhook_id=[0-9]{1,20}$/;
const ORDER_TOPICS = new Set(['order.created', 'order.updated', 'order.deleted', 'order.restored']);

export type WebhookOutcome = 'ACCEPTED' | 'DUPLICATE' | 'IGNORED';

export interface WebhookRequest {
  publicId: string;
  body: Buffer;
  header: (name: string) => string | undefined;
  contentType: string | undefined;
  requestId: string;
}

const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found');
const badSignature = () =>
  new AppError(
    401,
    'UNAUTHENTICATED',
    'Signature required',
    'The webhook signature is missing or invalid.',
  );

/** PostgreSQL `jsonb` refuses U+0000; drop it from every string (the hash covers the raw bytes). */
export function withoutNul(value: unknown): unknown {
  if (typeof value === 'string')
    return value.includes('\u0000') ? value.split('\u0000').join('') : value;
  if (Array.isArray(value)) return value.map(withoutNul);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        withoutNul(k) as string,
        withoutNul(v),
      ]),
    );
  }
  return value;
}

export class WebhookReceiver {
  constructor(private readonly deps: Deps) {}

  async receive(request: WebhookRequest): Promise<WebhookOutcome> {
    const { db, logger } = this.deps;
    if (!PUBLIC_ID.test(request.publicId)) throw notFound();
    const integration = await db.integration.findUnique({
      where: { publicId: request.publicId },
      select: { id: true, workspaceId: true, status: true },
    });
    if (!integration || integration.status === 'DISABLED') throw notFound();
    const ids = { workspaceId: integration.workspaceId, integrationId: integration.id };
    const integrationRef = pseudonymize(
      this.deps.config.sessionSecret,
      'integration',
      integration.id,
    );

    const text = request.body.toString('utf8');
    const isForm = (request.contentType ?? '').startsWith('application/x-www-form-urlencoded');
    const signature = request.header('x-wc-webhook-signature');

    // An unsigned delivery check carries only a webhook number: answer it, store nothing.
    if (!signature && isForm && PING.test(text.trim())) {
      logger.info({ requestId: request.requestId, integrationRef }, 'webhook ping (unsigned)');
      return 'IGNORED';
    }
    if (!signature) {
      logger.warn(
        { requestId: request.requestId, integrationRef },
        'webhook rejected: no signature',
      );
      throw badSignature();
    }
    const now = this.deps.now();
    const secrets = await verifyingWebhookSecrets(db, integrationKeys(this.deps), ids, now);
    const verified = secrets.some((secret) =>
      safeEqual(signature, createHmac('sha256', secret).update(request.body).digest('base64')),
    );
    if (!verified) {
      logger.warn(
        {
          requestId: request.requestId,
          integrationRef,
          bodyBytes: request.body.length,
          candidateSecrets: secrets.length,
        },
        'webhook rejected: bad signature',
      );
      throw badSignature();
    }
    // A signed delivery check is stored as IGNORED (T-032); everything else must be JSON.
    const ping = isForm && PING.test(text.trim());
    if (!ping && !(request.contentType ?? '').startsWith('application/json')) {
      throw problems.unsupportedMediaType();
    }
    let payload: unknown;
    if (ping) {
      payload = { webhook_id: text.trim().slice('webhook_id='.length) };
    } else {
      try {
        payload = JSON.parse(text);
      } catch {
        throw problems.malformed('The webhook body is not valid JSON.');
      }
    }
    const payloadSha256 = createHash('sha256').update(request.body).digest('hex');
    const rawTopic = (request.header('x-wc-webhook-topic') ?? '').trim().toLowerCase();
    const topic = ping ? 'webhook.ping' : TOPIC.test(rawTopic) ? rawTopic : 'unknown.topic';
    const object =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null;
    const resourceId =
      !ping && object && Number.isSafeInteger(object.id) && (object.id as number) > 0
        ? String(object.id)
        : null;
    const modified =
      object && typeof object.date_modified_gmt === 'string'
        ? parseWooGmt(object.date_modified_gmt)
        : null;
    const handled = ORDER_TOPICS.has(topic) && resourceId !== null;
    const short = (value: string | undefined) => (value ? value.slice(0, 100) : null);

    return db.$transaction(async (tx) => {
      const data: Prisma.WebhookInboxCreateManyInput = {
        ...ids,
        channel: 'WEBHOOK',
        topic,
        resourceId,
        webhookId: short(request.header('x-wc-webhook-id')),
        deliveryId: short(request.header('x-wc-webhook-delivery-id')),
        dedupKey: `${topic}:${resourceId ?? '-'}:${payloadSha256}`,
        payloadSha256,
        payloadJson: withoutNul(payload) as Prisma.InputJsonValue,
        resourceModifiedAt: modified,
        receivedAt: now,
        status: handled ? 'RECEIVED' : 'IGNORED',
        reason: handled
          ? null
          : ping
            ? 'PING'
            : ORDER_TOPICS.has(topic)
              ? 'NO_RESOURCE_ID'
              : 'TOPIC_NOT_HANDLED',
        processedAt: handled ? null : now,
      };
      const inserted = await tx.webhookInbox.createManyAndReturn({
        data: [data],
        skipDuplicates: true,
        select: { id: true },
      });
      await tx.integration.update({
        where: { id: integration.id },
        data: { lastWebhookAt: now },
      });
      const row = inserted[0];
      if (!row) return 'DUPLICATE';
      if (!handled) return 'IGNORED';
      await enqueueJobInTx(tx, {
        workspaceId: integration.workspaceId,
        type: PROCESS_INBOX_JOB,
        payload: { inboxId: row.id },
        idempotencyKey: `inbox:${row.id}`,
        now,
      });
      return 'ACCEPTED';
    });
  }
}
