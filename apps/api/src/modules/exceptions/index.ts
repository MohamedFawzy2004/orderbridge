// Public API of the exceptions module. Other modules import only from this file (NFR-016).
export { ExceptionService, hasAssignedActiveException } from './service.js';
export { CalendarService, loadWorkspaceSla } from './calendar.js';
export { createExceptionRoutes, createSettingsRoutes } from './routes.js';
export {
  RULES_CONSUMER,
  RULE_EVENT_TYPES,
  handleRuleEvent,
  sweepAutoClose,
  sweepBreaches,
  sweepFollowUps,
  sweepReturnOverdue,
  sweepStuck,
} from './rules.js';
export type { OutboxMessage } from './rules.js';
export { sweepCodNotRemitted } from './cod-rules.js';
export { unassignMemberExceptionsInTx } from './store.js';
export { subtractBusinessMinutes } from './sla.js';
