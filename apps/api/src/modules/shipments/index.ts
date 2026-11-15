// Public API of the shipments module. Other modules import only from this file (NFR-016).
export {
  ShipmentService,
  REEVALUATE_JOB,
  cancelPreHandoverShipmentsInTx,
  lockOrderShipmentsInTx,
  orderShipmentFacts,
} from './service.js';
export { ShipmentEventImportService } from './event-import.js';
export { runReevaluation } from './reevaluate.js';
export { applyShipmentEventInTx } from './apply.js';
export { normalizeTrackingNumber } from './state-machine.js';
export { createShipmentEventImportRoutes, createShipmentRoutes } from './routes.js';
