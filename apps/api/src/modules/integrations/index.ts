// Public API of the integrations module. Other modules import only from this file (NFR-016).
export {
  IntegrationService,
  BACKFILL_JOB,
  PROCESS_INBOX_JOB,
  defaultIntegrationNet,
  type IntegrationNet,
} from './service.js';
export { createIntegrationRoutes } from './routes.js';
export { WebhookReceiver, WEBHOOK_MAX_BYTES } from './webhook.js';
export { processInboxItem, type InboxOutcome } from './processor.js';
export {
  runBackfill,
  scheduleBackfills,
  BackfillRetryError,
  BACKFILL_EVERY_MS,
  BACKFILL_MAX_PAGES,
  SYNC_FAILURE_AFTER,
  type BackfillContext,
} from './backfill.js';
