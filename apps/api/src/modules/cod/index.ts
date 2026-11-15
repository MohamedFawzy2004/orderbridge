// Public API of the cod module. Other modules import only from this file (NFR-016).
import type { Deps } from '../../http/context.js';
import { CodAdjustmentService } from './adjustments.js';
import { FeeAgreementService } from './fee-agreements.js';
import { createCodRoutes } from './routes.js';
import { SettlementService } from './settlement.js';
import { CodStatementImportService } from './statement-import.js';
import { CodStatementService } from './statements.js';

export { settlementsInTx } from './settlement.js';
export { nextAdjustmentNumberInTx } from './adjustments.js';
export { COD_CONSUMER, COD_EVENT_TYPES, handleRefundDecision } from './refund-proposals.js';

export function codRoutes(deps: Deps) {
  return createCodRoutes({
    feeAgreements: new FeeAgreementService(deps),
    imports: new CodStatementImportService(deps),
    statements: new CodStatementService(deps),
    adjustments: new CodAdjustmentService(deps),
    settlement: new SettlementService(deps),
  });
}
