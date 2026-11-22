import { MetaResponseSchema } from '@orderbridge/contracts';
import type { Deps } from '../../http/context.js';
import { defineRoute, type AnyRoute } from '../../http/route.js';

/** Public: what the web app needs before sign-in (the demo banner comes from the server, FR-053). */
export function createMetaRoutes(deps: Deps): AnyRoute[] {
  return [
    defineRoute({
      method: 'get',
      path: '/meta',
      summary: 'Public server facts for the web app (demo mode)',
      tag: 'system',
      access: { kind: 'public' },
      response: MetaResponseSchema,
      handler: async () => ({ data: { demoMode: deps.config.demoMode } }),
    }),
  ];
}
