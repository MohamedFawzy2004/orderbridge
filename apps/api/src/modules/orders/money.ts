// Exact money handling lives in @orderbridge/contracts so the API and the web app share one parser.
export {
  amountRuleViolations,
  computeAmounts,
  formatMinor,
  normalizeDigits,
  parseMinorUnits,
  type AmountInputs,
  type AmountRuleViolation,
  type ComputedAmounts,
  type MoneyParseResult,
} from '@orderbridge/contracts';
