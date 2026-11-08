import { z } from 'zod';

/** NFR-008: health output carries no version, host, or secret detail. */
export const HealthResponseSchema = z.object({ status: z.enum(['ok', 'unavailable']) });
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
