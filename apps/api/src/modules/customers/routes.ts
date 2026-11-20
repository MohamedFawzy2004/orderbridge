import {
  AnonymizeCustomerRequestSchema,
  AnonymizeCustomerResponseSchema,
  RevealQuerySchema,
  RevealResponseSchema,
} from '@orderbridge/contracts';
import { metaOf, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { CustomerService } from './service.js';

export function createCustomerRoutes(service: CustomerService) {
  return [
    defineRoute({
      method: 'post',
      path: '/workspaces/:workspaceId/customers/:customerId/reveal',
      summary:
        'Reveal a customer’s full phone and address once (audited, not cached, rate limited; FR-016)',
      tag: 'customers',
      access: { kind: 'workspace', permission: 'customer.pii.reveal' },
      rateLimit: 'reveal',
      query: RevealQuerySchema,
      response: RevealResponseSchema,
      handler: async (ctx) => {
        ctx.res.setHeader('Cache-Control', 'no-store');
        return {
          data: await service.reveal(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.customerId ?? '',
            { requestId: ctx.requestId, ipHash: ctx.ipHash },
            ctx.query.orderId,
          ),
        };
      },
    }),
    defineRoute({
      method: 'post',
      path: '/workspaces/:workspaceId/customers/:customerId/anonymize',
      summary:
        'Anonymize a customer on a privacy request: tombstones, linked store payloads redacted (FR-054)',
      tag: 'customers',
      access: { kind: 'workspace', permission: 'data_subject.request.execute' },
      stepUp: 'policy',
      idempotent: true,
      noStore: true,
      body: AnonymizeCustomerRequestSchema,
      response: AnonymizeCustomerResponseSchema,
      handler: async (ctx) => ({
        data: await service.anonymize(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.customerId ?? '',
          metaOf(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}
