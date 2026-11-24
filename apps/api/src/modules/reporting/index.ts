// Public API of the reporting module. Other modules import only from this file (NFR-016).
export {
  KpiService,
  NON_MUTATING_AUDIT_ACTIONS,
  UNEXPLAINED_AFTER_MS,
  UNOWNED_AFTER_BUSINESS_MINUTES,
} from './kpis.js';
export { createReportingRoutes } from './routes.js';
export { ShipmentAggregateService } from './shipment-aggregates.js';
export { monthWindow, weekWindow } from './windows.js';
