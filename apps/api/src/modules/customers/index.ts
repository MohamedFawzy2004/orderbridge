// Public API of the customers module. Other modules import only from this file (NFR-016).
export { normalizePhone, maskPhone, type NormalizedPhone } from './phone.js';
export {
  CustomerService,
  canRevealNow,
  customerColumns,
  exportContact,
  maskedCustomer,
  orderAddressSnapshot,
  sameName,
  type CustomerInput,
  type CustomerRow,
} from './service.js';
export { createCustomerRoutes } from './routes.js';
