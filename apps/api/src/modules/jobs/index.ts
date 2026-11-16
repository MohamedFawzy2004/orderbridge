// Public API of the jobs module. Other modules import only from this file (NFR-016).
export {
  enqueueJobInTx,
  claimJobs,
  completeJob,
  failJob,
  sanitizeError,
  backoffMs,
  PermanentJobError,
} from './queue.js';
export type { ClaimedJob } from './queue.js';
export { JobConsoleService, type DiscardHook } from './console.js';
export { createJobRoutes } from './routes.js';
