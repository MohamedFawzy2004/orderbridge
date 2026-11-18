/**
 * Customer anonymization (FR-054, M7 slice 5). Lazy bundle: registered by the order detail screen
 * (`pages/orders/AnonymizeCustomer.tsx`), so it is not part of the first download.
 */
export const enPrivacy = {
  'privacy.anonymize': 'Anonymize customer…',
  'privacy.anonymize.title': 'Anonymize this customer?',
  'privacy.anonymize.description': 'Use this for a privacy request. It cannot be undone.',
  'privacy.anonymize.effects':
    'The name, phone and address are replaced on every order of this customer. Store payloads and imported CSV cells of those orders are removed. Orders, amounts, shipments, returns, COD lines and the audit log stay.',
  'privacy.anonymize.notes':
    'Notes typed by your team are not changed. Check them yourself if they mention this person.',
  'privacy.anonymize.confirmLabel': 'Type ANONYMIZE to confirm',
  'privacy.anonymize.confirmError': 'Type ANONYMIZE in capital letters.',
  'privacy.anonymize.submit': 'Anonymize',
  'privacy.anonymize.pending': 'Anonymizing…',
  'privacy.anonymize.done':
    'Customer anonymized. {orders} order(s) kept; {payloads} store payload(s) removed.',
  'privacy.anonymize.pendingPayloads':
    '{count} store update(s) for this customer are still being processed. They will be removed automatically within 30 days.',
} as const;
