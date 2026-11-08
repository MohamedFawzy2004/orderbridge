// Public API of the audit module. Other modules import only from this file (NFR-016).
export { recordAudit, redactSummary, type AuditActor, type AuditInput } from './service.js';
export { auditRoutes } from './routes.js';
