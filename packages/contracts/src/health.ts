import { z } from 'zod';

/** NFR-008: health output carries no version, host, or secret detail. */
export const HealthResponseSchema = z.object({ status: z.enum(['ok', 'unavailable']) });
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * Public facts the web app needs before sign-in (M8, FR-053): whether this server runs the
 * fictional demo, so the banner comes from the server and not from a build flag.
 */
export const MetaResponseSchema = z.object({ data: z.object({ demoMode: z.boolean() }) });
export type MetaResponse = z.infer<typeof MetaResponseSchema>;
