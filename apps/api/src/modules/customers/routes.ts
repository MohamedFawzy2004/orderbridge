import { RevealResponseSchema } from '@orderbridge/contracts';
import { requireAuth, requireMembership } from '../../http/context.js';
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
      response: RevealResponseSchema,
      handler: async (ctx) => {
        ctx.res.setHeader('Cache-Control', 'no-store');
        return {
          data: await service.reveal(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.customerId ?? '',
            { requestId: ctx.requestId, ipHash: ctx.ipHash },
          ),
        };
      },
    }),
  ];
}
