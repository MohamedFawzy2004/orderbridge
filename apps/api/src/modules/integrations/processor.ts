import type { Db, Tx } from '../../infra/db.js';
import { applyStorefrontOrderInTx, type StorefrontResult } from '../orders/index.js';
import { normalizeWooOrder } from './woo-order.js';

/**
 * Inbox processor (docs/08 §3 steps 6–8, FR-046, FR-047, DR-016, D-4). One job per inbox row; the
 * row is locked, its payload normalized and applied, and its outcome recorded in one transaction.
 * A row that is no longer RECEIVED was already handled, so a retried or duplicated job is a no-op.
 *
 * Outcomes on the inbox row:
 * - PROCESSED: an order was created or a newer revision applied (conflicts are flagged on the order).
 * - IGNORED: status not ingested (D-1), unmapped status for a new order, an identical revision,
 *   a deleted order, or an integration that was disabled after the delivery was accepted.
 * - IGNORED_STALE: older than the revision already applied.
 * - CONFLICT: same `date_modified` as the applied revision with different content (not applied).
 * - QUARANTINED: the payload fails the normalizer (non-EGP, tax/fees, inexact amounts …); never
 *   retried, visible in the inbox for a person.
 * Transient errors (database, locks) throw, so the job runner retries with backoff.
 */

export type InboxOutcome = 'PROCESSED' | 'IGNORED' | 'IGNORED_STALE' | 'CONFLICT' | 'QUARANTINED';

function outcomeOf(result: StorefrontResult): {
  status: InboxOutcome;
  reason: string | null;
  orderId: string | null;
} {
  switch (result.outcome) {
    case 'CREATED':
    case 'APPLIED':
      return { status: 'PROCESSED', reason: null, orderId: result.orderId };
    case 'DUPLICATE':
      return { status: 'IGNORED', reason: 'SAME_REVISION', orderId: result.orderId };
    case 'STALE':
      return { status: 'IGNORED_STALE', reason: 'OLDER_REVISION', orderId: result.orderId };
    case 'CONFLICT':
      return { status: 'CONFLICT', reason: 'SAME_MODIFIED_TIME', orderId: result.orderId };
    case 'NOT_INGESTED':
      return { status: 'IGNORED', reason: result.reason, orderId: null };
  }
}

export async function processInboxItem(
  db: Db,
  inboxId: string,
  now: Date,
): Promise<InboxOutcome | 'ALREADY_HANDLED'> {
  return db.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "webhook_inbox" WHERE "id" = ${inboxId}::uuid FOR UPDATE`;
      if (locked.length === 0) return 'ALREADY_HANDLED';
      const row = await tx.webhookInbox.findUnique({
        where: { id: inboxId },
        select: {
          id: true,
          workspaceId: true,
          integrationId: true,
          topic: true,
          status: true,
          attempts: true,
          payloadJson: true,
          integration: { select: { status: true } },
        },
      });
      if (!row || row.status !== 'RECEIVED') return 'ALREADY_HANDLED';

      const finish = async (
        status: InboxOutcome,
        reason: string | null,
        orderId: string | null,
        lastError: string | null = null,
      ) => {
        await tx.webhookInbox.update({
          where: { id: row.id },
          data: {
            status,
            reason,
            orderId,
            lastError,
            attempts: row.attempts + 1,
            processedAt: now,
          },
        });
        return status;
      };

      if (row.integration.status === 'DISABLED') {
        return finish('IGNORED', 'INTEGRATION_DISABLED', null);
      }
      // A deleted (trashed) storefront order carries no revision to apply; the order stays as is.
      if (row.topic === 'order.deleted') return finish('IGNORED', 'ORDER_DELETED', null);

      const normalized = normalizeWooOrder(row.payloadJson);
      if (!normalized.ok) {
        return finish('QUARANTINED', normalized.reason, null, normalized.detail.slice(0, 500));
      }
      const order = normalized.order;
      const result = await applyStorefrontOrderInTx(tx, {
        workspaceId: row.workspaceId,
        integrationId: row.integrationId,
        externalId: order.externalId,
        sourceStatus: order.sourceStatus,
        intent: order.intent,
        placedAt: order.createdAt,
        modifiedAt: order.modifiedAt,
        paymentMethod: order.paymentMethod,
        currency: order.currency,
        itemsSubtotalMinor: order.itemsSubtotalMinor,
        shippingChargedToCustomerMinor: order.shippingChargedToCustomerMinor,
        discountMinor: order.discountMinor,
        codAmountDueMinor: order.codAmountDueMinor,
        prepaidAmountMinor: order.prepaidAmountMinor,
        items: order.items,
        customer: order.customer,
        projectionSha256: order.projectionSha256,
        sourceEventId: row.id,
        now,
      });
      const outcome = outcomeOf(result);
      return finish(outcome.status, outcome.reason, outcome.orderId);
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An operator discarded a stopped inbox job (FR-048): its inbox row would otherwise stay RECEIVED
 * for ever. Closed as IGNORED with reason JOB_DISCARDED, in the discard's own transaction; a row
 * already handled is left as it is. The payload facts stay untouched (guard trigger).
 */
export async function closeInboxOfDiscardedJobInTx(
  tx: Tx,
  job: { workspaceId: string; payload: unknown; now: Date },
): Promise<void> {
  const inboxId = (job.payload as { inboxId?: unknown } | null)?.inboxId;
  if (typeof inboxId !== 'string' || !UUID.test(inboxId)) return;
  await tx.webhookInbox.updateMany({
    where: { id: inboxId, workspaceId: job.workspaceId, status: 'RECEIVED' },
    data: { status: 'IGNORED', reason: 'JOB_DISCARDED', processedAt: job.now },
  });
}
