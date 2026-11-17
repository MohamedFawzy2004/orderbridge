import {
  ConnectWooCommerceRequestSchema,
  ExpectedVersionRequestSchema,
  InboxListQuerySchema,
  InboxListResponseSchema,
  IntegrationListResponseSchema,
  IntegrationResponseSchema,
  IntegrationSyncResponseSchema,
  RotateIntegrationSecretsRequestSchema,
  WebhookAckResponseSchema,
} from '@orderbridge/contracts';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { IntegrationService } from './service.js';
import { WEBHOOK_MAX_BYTES, type WebhookReceiver } from './webhook.js';

const WS = '/workspaces/:workspaceId';

/** Store connections (docs/07 §3.8). Responses never contain secrets (FR-049). */
export function createIntegrationRoutes(
  integrations: IntegrationService,
  webhooks: WebhookReceiver,
) {
  const one = `${WS}/integrations/:integrationId`;
  return [
    defineRoute({
      method: 'post',
      path: '/webhooks/woocommerce/:integrationPublicId',
      summary:
        'WooCommerce webhook delivery: raw body ≤ 1 MB, HMAC-SHA256 signature, stored before 200 (FR-046)',
      tag: 'webhooks',
      access: { kind: 'webhook', maxBytes: WEBHOOK_MAX_BYTES },
      response: WebhookAckResponseSchema,
      handler: async (ctx) => ({
        data: {
          status: await webhooks.receive({
            publicId: ctx.params.integrationPublicId ?? '',
            body: ctx.upload ?? Buffer.alloc(0),
            header: (name) => ctx.req.get(name),
            contentType: ctx.req.get('content-type'),
            requestId: ctx.requestId,
          }),
        },
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/integrations`,
      summary: 'Store connections with health; never returns secrets (FR-049)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.health.read' },
      noStore: true,
      response: IntegrationListResponseSchema,
      handler: async (ctx) => ({ data: await integrations.list(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'get',
      path: one,
      summary: 'One store connection with health (FR-049)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.health.read' },
      noStore: true,
      response: IntegrationResponseSchema,
      handler: async (ctx) => ({
        data: await integrations.get(requireMembership(ctx), ctx.params.integrationId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/integrations/woocommerce`,
      summary:
        'Connect a WooCommerce store: address check, read-only test call, encrypted secrets (FR-045)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.manage' },
      stepUp: 'policy',
      idempotent: true,
      noStore: true,
      body: ConnectWooCommerceRequestSchema,
      response: IntegrationResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await integrations.connect(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'put',
      path: `${one}/secrets`,
      summary: 'Replace REST API keys (tested first) and/or the webhook secret (FR-045)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.manage' },
      stepUp: 'policy',
      noStore: true,
      body: RotateIntegrationSecretsRequestSchema,
      response: IntegrationResponseSchema,
      handler: async (ctx) => ({
        data: await integrations.rotate(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.integrationId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${one}/sync`,
      summary: 'Queue a backfill of recently modified orders (FR-047)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.manage' },
      idempotent: true,
      response: IntegrationSyncResponseSchema,
      successStatus: 202,
      handler: async (ctx) => ({
        data: await integrations.requestSync(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.integrationId ?? '',
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${one}/disable`,
      summary: 'Disable a store connection; its webhooks then get 404 (FR-045)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.manage' },
      stepUp: 'policy',
      idempotent: true,
      body: ExpectedVersionRequestSchema,
      response: IntegrationResponseSchema,
      handler: async (ctx) => ({
        data: await integrations.disable(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.integrationId ?? '',
          ctx.body.expectedVersion,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${one}/inbox`,
      summary: 'Received webhook and backfill items, newest first, without payloads (FR-049)',
      tag: 'integrations',
      access: { kind: 'workspace', permission: 'integration.health.read' },
      query: InboxListQuerySchema,
      response: InboxListResponseSchema,
      handler: async (ctx) =>
        integrations.inbox(requireMembership(ctx), ctx.params.integrationId ?? '', ctx.query),
    }),
  ];
}
