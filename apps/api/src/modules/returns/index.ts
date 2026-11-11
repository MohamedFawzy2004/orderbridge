// Public API of the returns module. Other modules import only from this file (NFR-016).
export { ReturnService, loadReturnPolicy } from './service.js';
export { createReturnRoutes } from './routes.js';
export { RETURNS_CONSUMER, RETURNS_EVENT_TYPES, handleReturnShipmentEvent } from './consumer.js';
export {
  allocateDiscount,
  itemsRefundCap,
  orderEligibility,
  allowedReturnActions,
} from './state.js';
