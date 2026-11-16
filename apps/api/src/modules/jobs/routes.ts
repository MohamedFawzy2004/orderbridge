import {
  DiscardJobRequestSchema,
  JobListQuerySchema,
  JobListResponseSchema,
  JobResponseSchema,
} from '@orderbridge/contracts';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { JobConsoleService } from './console.js';

const WS = '/workspaces/:workspaceId';

/** Failed-job console (docs/07 §3.8, FR-048). OWNER and OPERATIONS_MANAGER only. */
export function createJobRoutes(jobs: JobConsoleService) {
  const one = `${WS}/jobs/:jobId`;
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/jobs`,
      summary:
        'Jobs that need a person (dead, quarantined, retrying) or a chosen status, newest first (FR-048)',
      tag: 'jobs',
      access: { kind: 'workspace', permission: 'jobs.read' },
      query: JobListQuerySchema,
      response: JobListResponseSchema,
      handler: async (ctx) => jobs.list(requireMembership(ctx), ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: one,
      summary: 'One job with its sanitized error and the ids it refers to; no payload (FR-048)',
      tag: 'jobs',
      access: { kind: 'workspace', permission: 'jobs.read' },
      response: JobResponseSchema,
      handler: async (ctx) => ({
        data: await jobs.get(requireMembership(ctx), ctx.params.jobId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${one}/retry`,
      summary: 'Queue a dead or quarantined job again; a second retry changes nothing (FR-048)',
      tag: 'jobs',
      access: { kind: 'workspace', permission: 'jobs.retry' },
      idempotent: true,
      response: JobResponseSchema,
      handler: async (ctx) => ({
        data: await jobs.retry(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.jobId ?? '',
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${one}/discard`,
      summary: 'Discard a dead or quarantined job with a reason (FR-048)',
      tag: 'jobs',
      access: { kind: 'workspace', permission: 'jobs.discard' },
      idempotent: true,
      body: DiscardJobRequestSchema,
      response: JobResponseSchema,
      handler: async (ctx) => ({
        data: await jobs.discard(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.jobId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}
