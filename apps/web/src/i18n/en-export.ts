/**
 * CSV exports of orders, exceptions and returns (FR-052, M7 slice 7). Lazy bundle: registered by
 * `components/ExportCsv.tsx`, which only the list screens load, so it is not in the first download.
 */
export const enExport = {
  'export.csv': 'Export CSV',
  'export.pending': 'Preparing CSV…',
  'export.done': 'Downloaded {file}.',
  'export.masked': 'Contact details masked',
  'export.maskedHint': 'Masked phone, city and governorate, as on screen.',
  'export.withContact': 'With full phone and street address',
  'export.withContactHint': 'Recorded in the audit log under your name.',
  'export.offline': 'You appear to be offline. Try again when you are connected.',
  'export.scope': 'Exports the rows that match the current filters, up to 5,000.',
} as const;
