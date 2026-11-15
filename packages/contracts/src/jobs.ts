import { z } from 'zod';

/**
 * Failed-job console (FR-048, docs/07 §3.8). A job is shown with its sanitized error and the ids it
 * refers to, never its full payload. Only jobs of the caller's workspace are visible.
 */
export const JOB_STATUSES = [
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'DEAD',
  'QUARANTINED',
  'DISCARDED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * Console filters. `RETRYING` is a queued job that has already failed at least once (there is no
 * stored `FAILED` state). Without a filter the console shows what needs a person: `DEAD`,
 * `QUARANTINED` and `RETRYING`.
 */
export const JOB_CONSOLE_FILTERS = ['RETRYING', 'DEAD', 'QUARANTINED', 'DISCARDED'] as const;
export type JobConsoleFilter = (typeof JOB_CONSOLE_FILTERS)[number];

/** Only a job that has stopped for good can be retried or discarded by a person. */
export const JOB_ACTIONABLE_STATUSES = ['DEAD', 'QUARANTINED'] as const;

export const JOB_TYPE_LABELS: Record<string, string> = {
  'outbox.deliver': 'Event delivery',
  'shipments.reevaluate_unmapped': 'Status re-evaluation',
  'integration.backfill': 'Store sync',
  'integration.process_inbox': 'Store order processing',
};

export const JobListQuerySchema = z
  .object({
    status: z.enum(JOB_CONSOLE_FILTERS).optional(),
    type: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]{0,63}$/)
      .optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    /** A job id, or words from its error message. */
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type JobListQuery = z.infer<typeof JobListQuerySchema>;

export const JobSummarySchema = z.object({
  id: z.uuid(),
  type: z.string(),
  status: z.enum(JOB_STATUSES),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  lastError: z.string().nullable(),
  runAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type JobSummary = z.infer<typeof JobSummarySchema>;

export const JobDetailSchema = JobSummarySchema.extend({
  /** The ids the job refers to (inbox item, store connection …); other payload fields are hidden. */
  references: z.record(z.string(), z.uuid()),
  discardedAt: z.iso.datetime().nullable(),
  discardedByUserId: z.uuid().nullable(),
  discardReason: z.string().nullable(),
  canRetry: z.boolean(),
  canDiscard: z.boolean(),
});
export type JobDetail = z.infer<typeof JobDetailSchema>;

export const JobListResponseSchema = z.object({
  data: z.array(JobSummarySchema),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});
export const JobResponseSchema = z.object({ data: JobDetailSchema });

export const DiscardJobRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();
export type DiscardJobRequest = z.infer<typeof DiscardJobRequestSchema>;
