import { z } from 'zod';

/**
 * Storefront integrations (FR-045…FR-049, docs/07 §3.8, DR-053). Secrets go in and never come out:
 * no response contains a consumer key, consumer secret or webhook secret, only whether one is set.
 */

export const INTEGRATION_STATUSES = ['ACTIVE', 'CREDENTIAL_ERROR', 'DISABLED'] as const;
export const INBOX_STATUSES = [
  'RECEIVED',
  'PROCESSED',
  'IGNORED',
  'IGNORED_STALE',
  'CONFLICT',
  'QUARANTINED',
] as const;
export const INBOX_CHANNELS = ['WEBHOOK', 'BACKFILL'] as const;

/** Rotated webhook secrets keep verifying for this long (DR-054). */
export const WEBHOOK_SECRET_GRACE_HOURS = 24;

const name = z.string().trim().min(1).max(120);
/** WooCommerce REST keys are `ck_…` / `cs_…` followed by hex; kept lenient on length. */
const consumerKey = z
  .string()
  .trim()
  .regex(/^ck_[A-Za-z0-9]{20,64}$/, 'Paste the consumer key that starts with ck_');
const consumerSecret = z
  .string()
  .trim()
  .regex(/^cs_[A-Za-z0-9]{20,64}$/, 'Paste the consumer secret that starts with cs_');
/** The secret typed into the WooCommerce webhook form. Long and random; never shown again. */
const webhookSecret = z
  .string()
  .min(24, 'Use at least 24 characters')
  .max(200)
  .regex(/^[\x21-\x7e]+$/, 'Use printable characters without spaces');

export const ConnectWooCommerceRequestSchema = z
  .object({
    name,
    storeUrl: z.string().trim().min(1).max(255),
    consumerKey,
    consumerSecret,
    webhookSecret,
  })
  .strict();
export type ConnectWooCommerceRequest = z.infer<typeof ConnectWooCommerceRequestSchema>;

export const RotateIntegrationSecretsRequestSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    consumerKey: consumerKey.optional(),
    consumerSecret: consumerSecret.optional(),
    webhookSecret: webhookSecret.optional(),
  })
  .strict()
  .refine((value) => (value.consumerKey === undefined) === (value.consumerSecret === undefined), {
    message: 'Replace the consumer key and secret together',
    path: ['consumerSecret'],
  })
  .refine((value) => value.consumerKey !== undefined || value.webhookSecret !== undefined, {
    message: 'Enter new REST API keys, a new webhook secret, or both',
    path: ['webhookSecret'],
  });
export type RotateIntegrationSecretsRequest = z.infer<typeof RotateIntegrationSecretsRequestSchema>;

export const ExpectedVersionRequestSchema = z
  .object({ expectedVersion: z.number().int().min(1) })
  .strict();

export const IntegrationSchema = z.object({
  id: z.uuid(),
  kind: z.literal('WOOCOMMERCE'),
  name: z.string(),
  storeUrl: z.string(),
  status: z.enum(INTEGRATION_STATUSES),
  /** Paste into WooCommerce → Settings → Advanced → Webhooks → Delivery URL. */
  webhookUrl: z.string(),
  credentialsSet: z.object({
    restApiKeys: z.boolean(),
    webhookSecret: z.boolean(),
  }),
  /** End of the grace window while a rotated webhook secret still verifies, if any. */
  previousWebhookSecretValidUntil: z.iso.datetime().nullable(),
  lastWebhookAt: z.iso.datetime().nullable(),
  lastSyncAt: z.iso.datetime().nullable(),
  lastSyncError: z.string().nullable(),
  lastTestedAt: z.iso.datetime().nullable(),
  consecutiveFailures: z.number().int(),
  /** Inbox counts over the last 7 days (FR-049); `received` is every entry, whatever its outcome. */
  inbox: z.object({
    received: z.number().int(),
    processed: z.number().int(),
    ignored: z.number().int(),
    conflict: z.number().int(),
    quarantined: z.number().int(),
  }),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type Integration = z.infer<typeof IntegrationSchema>;
export const IntegrationResponseSchema = z.object({ data: IntegrationSchema });
export const IntegrationListResponseSchema = z.object({ data: z.array(IntegrationSchema) });

export const IntegrationSyncResponseSchema = z.object({
  data: z.object({ jobId: z.uuid(), alreadyQueued: z.boolean() }),
});

export const InboxListQuerySchema = z
  .object({
    status: z.enum(INBOX_STATUSES).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type InboxListQuery = z.infer<typeof InboxListQuerySchema>;

/** One inbox row without its payload (payloads hold customer contact details). */
export const InboxEntrySchema = z.object({
  id: z.uuid(),
  channel: z.enum(INBOX_CHANNELS),
  topic: z.string(),
  resourceId: z.string().nullable(),
  deliveryId: z.string().nullable(),
  status: z.enum(INBOX_STATUSES),
  reason: z.string().nullable(),
  attempts: z.number().int(),
  receivedAt: z.iso.datetime(),
  processedAt: z.iso.datetime().nullable(),
  orderId: z.uuid().nullable(),
});
export type InboxEntry = z.infer<typeof InboxEntrySchema>;
export const InboxListResponseSchema = z.object({
  data: z.array(InboxEntrySchema),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});

export const WebhookAckResponseSchema = z.object({
  data: z.object({ status: z.enum(['ACCEPTED', 'DUPLICATE', 'IGNORED']) }),
});
