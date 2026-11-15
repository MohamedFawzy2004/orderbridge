/**
 * COD screen strings (M5: SCR-13 statements, SCR-14 line matching, SCR-15 adjustments, fee
 * agreements, the order settlement panel). Loaded with the COD chunks, not the first download:
 * `pages/cod/api.ts` registers this bundle (initial JS budget, scripts/check-bundle.mjs). Keys
 * stay typed through `MessageKey`.
 *
 * Wording rules (DR-007, DR-052): OrderBridge records and reconciles what the carrier reports; it
 * never moves money, never converts currency and never assumes a fee it was not given.
 */
export const enCod = {
  /* ---------- Shared ---------- */
  'cod.eyebrow': 'Cash on delivery',
  'cod.title': 'COD statements',
  'cod.statement': 'COD statement',
  'cod.intro':
    'Carrier remittance statements, matched line by line to your shipments. Nothing here moves money: it records what the carrier says it paid and what you decided about it.',
  'cod.importAction': 'Import statement',
  'cod.statementNumber': 'ST-{number}',
  'cod.adjustmentNumber': 'ADJ-{number}',
  'cod.backToStatements': 'Back to statements',
  'cod.cancel': 'Cancel',
  'cod.saving': 'Saving…',
  'cod.loadMore': 'Load more',
  'cod.loadingMore': 'Loading more…',
  'cod.sub.label': 'COD sections',
  'cod.sub.statements': 'Statements',
  'cod.sub.adjustments': 'Adjustments',
  'cod.sub.fees': 'Fee agreements',
  'cod.tabsLabel': 'Filter statements by review status',
  'cod.tab.all': 'All',
  'cod.empty': 'No COD statements yet. Import a carrier statement to start reconciling.',
  'cod.emptyFiltered': 'No statements with this status.',
  'cod.tableLabel': 'COD statements',
  'cod.openLines': '{count} open',

  /* ---------- Columns ---------- */
  'cod.col.statement': 'Statement',
  'cod.col.carrier': 'Carrier',
  'cod.col.status': 'Status',
  'cod.col.lines': 'Lines',
  'cod.col.needsReview': 'To review',
  'cod.col.total': 'Lines total',
  'cod.col.allocated': 'Allocated',
  'cod.col.imported': 'Imported ({zone})',
  'cod.col.line': 'Line',
  'cod.col.tracking': 'Tracking number',
  'cod.col.net': 'Net remitted',
  'cod.col.expected': 'Expected',
  'cod.col.actions': 'Actions',

  /* ---------- Review status (statement) ---------- */
  'cod.review.DRAFT': 'Draft',
  'cod.review.IN_REVIEW': 'In review',
  'cod.review.APPROVED': 'Approved',
  'cod.review.FINALIZED': 'Finalized',
  'cod.review.CORRECTED_BY_ADJUSTMENT': 'Corrected by adjustment',

  /* ---------- Matching status (line) ---------- */
  'cod.matching.UNMATCHED': 'Unmatched',
  'cod.matching.CANDIDATE': 'Candidate',
  'cod.matching.NEEDS_REVIEW': 'Needs review',
  'cod.matching.MATCHED': 'Matched',
  'cod.matching.REJECTED': 'Rejected',

  /* ---------- Settlement status (shipment) ---------- */
  'cod.settlement.EXPECTATION_UNKNOWN': 'Expected amount unknown',
  'cod.settlement.NOT_RECEIVED': 'Not received',
  'cod.settlement.PARTIAL': 'Partly received',
  'cod.settlement.COMPLETE': 'Received in full',
  'cod.settlement.OVERPAID': 'Overpaid',
  'cod.settlement.SHORT_PAID': 'Short paid',
  'cod.settlement.REVERSED': 'Reversed',

  /* ---------- Adjustment status ---------- */
  'cod.adjStatus.DRAFT': 'Draft',
  'cod.adjStatus.IN_REVIEW': 'In review',
  'cod.adjStatus.APPROVED': 'Approved',
  'cod.adjStatus.FINALIZED': 'Finalized',
  'cod.adjStatus.DISCARDED': 'Discarded',

  /* ---------- Reason codes (why a line needs review) ---------- */
  'cod.reason.MISSING_IDENTIFIER': 'No tracking number on the line',
  'cod.reason.TRACKING_NOT_FOUND': 'Tracking number not found for this carrier',
  'cod.reason.TRACKING_AMBIGUOUS': 'Tracking number matches more than one shipment',
  'cod.reason.CURRENCY_MISMATCH': 'Currency is not EGP',
  'cod.reason.STATUS_NOT_COLLECTED': 'Shipment is not delivered (no cash collected)',
  'cod.reason.FEE_UNKNOWN': 'No fee agreement covers the delivery date',
  'cod.reason.FEE_MISMATCH': 'Fee differs from the agreement',
  'cod.reason.AMOUNT_SHORT': 'Less than expected',
  'cod.reason.AMOUNT_OVER': 'More than expected',
  'cod.reason.NEGATIVE_AMOUNT': 'Negative amount',
  'cod.reason.ZERO_AMOUNT': 'Zero amount',
  'cod.reason.DUPLICATE_LINE': 'Duplicate of an earlier line',
  'cod.reason.STATEMENT_TOTAL_MISMATCH': 'Statement total does not match its lines',
  'cod.reason.UNCONFIGURED_DEDUCTION': 'Deduction not in the fee agreement',
  'cod.reason.MULTIPLE_SHIPMENTS': 'More than one shipment could match',
  'cod.reason.NOT_COD_SHIPMENT': 'Order is not cash on delivery',

  /* ---------- Import fields ---------- */
  'cod.field.trackingNumber': 'Tracking number',
  'cod.field.lineKey': 'Statement line ID',
  'cod.field.collected': 'Collected amount',
  'cod.field.fee': 'Fee',
  'cod.field.adjustment': 'Carrier adjustment',
  'cod.field.otherDeductions': 'Other deductions',
  'cod.field.netRemitted': 'Net remitted',
  'cod.field.currency': 'Currency',
  'cod.field.finalSettlement': 'Final settlement flag',

  /* ---------- Errors ---------- */
  'cod.error.conflict':
    'Someone changed this while you were looking. The latest version is loaded; check it and try again.',
  'cod.error.sod': 'A different person must take this step (separation of duties).',
  'cod.error.overAllocation': 'This would allocate more than the line or shipment allows.',
  'cod.error.illegal': 'This step is not possible in the current status.',
  'cod.error.forbidden': 'Your role cannot do this.',

  /* ---------- Import ---------- */
  'cod.import.title': 'Import a COD statement',
  'cod.import.intro':
    'Upload the carrier’s remittance file. You check the mapping and every row before anything is saved.',
  'cod.import.correctionIntro':
    'This file corrects a finalized statement. The original stays unchanged; differences become adjustments for review.',
  'cod.import.step1': '1. Upload',
  'cod.import.step2': '2. Map columns',
  'cod.import.step3': '3. Check and commit',
  'cod.import.carrier': 'Carrier account',
  'cod.import.chooseCarrier': 'Choose a carrier account',
  'cod.import.carrierRequired': 'Choose the carrier account this statement is from.',
  'cod.import.file': 'Statement file (CSV)',
  'cod.import.fileHelp':
    'CSV up to 5 MB. UTF-8 or Windows-1256; comma, semicolon or tab separated.',
  'cod.import.fileRequired': 'Choose a CSV file.',
  'cod.import.fileTooLarge': 'The file is larger than 5 MB.',
  'cod.import.uploading': 'Uploading…',
  'cod.import.upload': 'Upload',
  'cod.import.fileSummary': '{name} from {carrier}',
  'cod.import.required': 'required',
  'cod.import.notInFile': 'Not in this file',
  'cod.import.decimalStyle': 'Decimal separator',
  'cod.import.decimalDot': 'Dot (1,250.50)',
  'cod.import.decimalComma': 'Comma (1.250,50)',
  'cod.import.statementRef': 'Carrier statement reference (optional)',
  'cod.import.statementDate': 'Statement date (optional)',
  'cod.import.headerTotal': 'Statement total (optional)',
  'cod.import.headerTotalHelp':
    'The total printed on the statement. If the lines do not add up to it, every line goes to review.',
  'cod.import.missingRequired': 'Map these columns first: {fields}.',
  'cod.import.previewFailed': 'The file could not be checked.',
  'cod.import.checking': 'Checking…',
  'cod.import.recheck': 'Check again',
  'cod.import.check': 'Check rows',
  'cod.import.discard': 'Discard upload',
  'cod.import.rows': 'Rows',
  'cod.import.valid': 'Valid',
  'cod.import.invalid': 'With problems',
  'cod.import.duplicates': 'Duplicates',
  'cod.import.missingId': 'No tracking number',
  'cod.import.otherCurrency': 'Not EGP',
  'cod.import.linesTotal': 'Lines total',
  'cod.import.totalMismatch':
    'The lines do not add up to the statement total. You can still import; every line will need review.',
  'cod.import.alreadyCommitted': 'This exact file was already imported.',
  'cod.import.openExisting': 'Open that statement',
  'cod.import.blocked': 'Fix the {count} rows with problems before committing.',
  'cod.import.ready':
    'Ready to import. Matching runs right after; nothing is approved automatically.',
  'cod.import.problemsLabel': 'Rows with problems',
  'cod.import.col.row': 'Row',
  'cod.import.col.problems': 'Problems',
  'cod.import.committing': 'Importing…',
  'cod.import.commit': 'Import {count} lines',

  /* ---------- Statement detail (SCR-14) ---------- */
  'cod.detail.file': 'File {name}',
  'cod.detail.ref': 'Ref {ref}',
  'cod.detail.export': 'Export CSV',
  'cod.detail.summary': 'Summary',
  'cod.detail.linesTotal': 'Lines total',
  'cod.detail.headerTotal': 'Statement total',
  'cod.detail.none': 'Not given',
  'cod.detail.allocated': 'Allocated to shipments',
  'cod.detail.lines': 'Lines',
  'cod.detail.totalMismatch': 'The statement total does not equal the sum of its lines.',
  'cod.detail.duplicates': '{count} duplicate lines were found and count once.',
  'cod.detail.snapshot': 'Finalized snapshot (SHA-256):',
  'cod.detail.rerun': 'Re-run matching',
  'cod.detail.rerunning': 'Matching…',
  'cod.detail.rerunDone': 'Matching ran again. Your decisions were kept.',
  'cod.detail.sodHint':
    'You imported this statement, so another FINANCE or OWNER member must approve it.',
  'cod.detail.importCorrection': 'Import corrected statement',
  'cod.detail.reviewed': 'Statement is now {status}.',
  'cod.detail.linesTitle': 'Statement lines',
  'cod.detail.linesSubtitle':
    'Exact matches are matched automatically. Anything uncertain waits for a decision.',
  'cod.detail.filter': 'Show lines',
  'cod.detail.filterAll': 'All lines',
  'cod.detail.noLines': 'No lines with this status.',
  'cod.detail.noTracking': 'No tracking number',
  'cod.detail.unknown': 'Unknown',
  'cod.detail.disputed': 'Disputed',
  'cod.detail.decide': 'Decide',
  'cod.detail.dispute': 'Dispute',
  'cod.detail.undispute': 'Clear dispute',
  'cod.detail.decideTitle': 'Decision for line #{line}',
  'cod.detail.decideIntro': 'Carrier reported {net}; expected {expected}.',
  'cod.detail.action': 'Decision',
  'cod.detail.findShipment': 'Find shipment by tracking number',
  'cod.detail.search': 'Search',
  'cod.detail.noShipments': 'No shipment found for that tracking number.',
  'cod.detail.pickShipment': 'Shipment',
  'cod.detail.shipmentRequired': 'Choose the shipment.',
  'cod.detail.amount': 'Amount to allocate (optional)',
  'cod.detail.amountHelp':
    'Leave empty to allocate the whole line. A part allocation leaves the rest for another shipment.',
  'cod.detail.reason': 'Reason',
  'cod.detail.reasonRequired': 'Give a reason of at least 3 characters.',
  'cod.detail.decided': 'Line #{line}: {action} recorded.',
  'cod.detail.comment': 'Comment (optional)',
  'cod.detail.commentRequiredLabel': 'Comment (required)',
  'cod.detail.commentRequired': 'Say what needs to change before this comes back.',
  'cod.detail.trail': 'Review trail',
  'cod.detail.trailZone': 'Times in {zone}',
  'cod.detail.importedBy': 'Imported by',
  'cod.detail.approvedBy': 'Approved by',
  'cod.detail.finalizedBy': 'Finalized by',
  'cod.detail.noTrail': 'No review steps yet.',
  'cod.detail.system': 'System',

  /* ---------- Submit blockers ---------- */
  'cod.blocker.LINES_UNMATCHED': 'Some lines are still unmatched.',
  'cod.blocker.LINES_UNDECIDED': 'Some lines still need a decision.',
  'cod.blocker.NO_LINES': 'The statement has no lines.',

  /* ---------- Review actions ---------- */
  'cod.reviewAction.SUBMIT': 'Submit for approval',
  'cod.reviewAction.RETURN': 'Return for changes',
  'cod.reviewAction.APPROVE': 'Approve',
  'cod.reviewAction.FINALIZE': 'Finalize',
  'cod.reviewAction.DISCARD': 'Discard',
  'cod.reviewHelp.SUBMIT':
    'Every line has a decision. A different FINANCE or OWNER member approves next.',
  'cod.reviewHelp.RETURN': 'Sends it back to draft so decisions can change.',
  'cod.reviewHelp.APPROVE':
    'Confirms the decisions. You cannot approve a statement you imported or an adjustment you created.',
  'cod.reviewHelp.FINALIZE':
    'Locks the figures and fee agreements used. Later changes need an adjustment. No money is moved.',
  'cod.reviewHelp.DISCARD': 'Drops this draft. It stays in the history as discarded.',

  /* ---------- Line decisions ---------- */
  'cod.action.MATCH': 'Match to shipment',
  'cod.action.ACCEPT_DISCREPANCY': 'Accept as reported',
  'cod.action.MARK_FINAL_SETTLEMENT': 'Accept as final settlement',
  'cod.action.REJECT': 'Reject line',
  'cod.action.UNMATCH': 'Undo decision',
  'cod.action.DISPUTE': 'Dispute with carrier',
  'cod.action.UNDISPUTE': 'Clear dispute',
  'cod.actionHelp.MATCH': 'Allocate this line, or part of it, to a shipment you choose.',
  'cod.actionHelp.ACCEPT_DISCREPANCY':
    'Allocate the reported amount to the identified shipment even though it differs from what was expected.',
  'cod.actionHelp.MARK_FINAL_SETTLEMENT':
    'Allocate it and declare the shipment fully settled. If it is under the expected amount, the shipment shows as short paid.',
  'cod.actionHelp.REJECT':
    'Exclude this line from reconciliation. Lines with an unknown expected amount can only be rejected.',
  'cod.actionHelp.UNMATCH': 'Remove the allocation or decision so the line can be decided again.',
  'cod.actionHelp.DISPUTE':
    'Flag the line as disputed with the carrier. It does not change any amount.',
  'cod.actionHelp.UNDISPUTE': 'Remove the dispute flag.',
  'cod.decision.ACCEPT_DISCREPANCY': 'Accepted as reported',
  'cod.decision.MARK_FINAL_SETTLEMENT': 'Accepted as final settlement',
  'cod.decision.MANUAL_MATCH': 'Matched by hand',
  'cod.decision.REJECT': 'Rejected',

  /* ---------- Review trail ---------- */
  'cod.trail.CREATE': 'Created',
  'cod.trail.SUBMIT': 'Submitted for approval',
  'cod.trail.RETURN': 'Returned for changes',
  'cod.trail.APPROVE': 'Approved',
  'cod.trail.FINALIZE': 'Finalized',
  'cod.trail.CORRECT': 'Corrected by an adjustment',
  'cod.trail.DISCARD': 'Discarded',

  /* ---------- Adjustments (SCR-15) ---------- */
  'cod.adj.title': 'COD adjustments',
  'cod.adj.intro':
    'Corrections to finalized statements: carrier corrections, refunds decided after payout and manual fixes. Each one is reviewed by two people. None of them moves money.',
  'cod.adj.create': 'New adjustment',
  'cod.adj.createIntro':
    'Record a correction against one shipment. It starts as a draft for review.',
  'cod.adj.createSubmit': 'Create draft',
  'cod.adj.created': '{number} created as a draft.',
  'cod.adj.reviewed': '{number} is now {status}.',
  'cod.adj.reviewIntro': 'Amount {amount}.',
  'cod.adj.filter': 'Status',
  'cod.adj.empty': 'No adjustments yet.',
  'cod.adj.emptyFiltered': 'No adjustments with this status.',
  'cod.adj.tableLabel': 'COD adjustments',
  'cod.adj.col.number': 'Adjustment',
  'cod.adj.col.amount': 'Amount',
  'cod.adj.col.reason': 'Reason',
  'cod.adj.col.created': 'Created ({zone})',
  'cod.adj.source.RETURN_REFUND_DECISION': 'From a return refund decision',
  'cod.adj.source.CARRIER_CORRECTION': 'Carrier correction',
  'cod.adj.source.MANUAL': 'Manual',
  'cod.adj.sodHint':
    'You created this adjustment, so another FINANCE or OWNER member must approve it.',
  'cod.adj.sodHintSubmitted':
    'You submitted this system proposal, so another FINANCE or OWNER member must approve it.',
  'cod.adj.direction': 'Direction',
  'cod.adj.deduct': 'Reduce what the carrier owes (negative)',
  'cod.adj.add': 'Increase what the carrier owes (positive)',
  'cod.adj.amount': 'Amount (EGP)',
  'cod.adj.amountZero': 'The amount must not be zero.',
  'cod.adj.reasonCode': 'Reason code',
  'cod.adj.reasonCodeHelp':
    'UPPER_CASE letters, digits and underscores, starting with a letter (for example CARRIER_FEE_REFUND).',
  'cod.adj.note': 'Note',
  'cod.adj.footnote': 'Adjustments count toward a shipment’s settlement only once finalized.',

  /* ---------- Fee agreements ---------- */
  'cod.fees.title': 'Fee agreements',
  'cod.fees.intro':
    'What each carrier deducts from collected cash, by version and start date. Without an agreement covering the delivery date, the expected amount is unknown and lines wait for review.',
  'cod.fees.pickCarrier': 'Choose a carrier account to see its fee agreements.',
  'cod.fees.versions': 'Versions',
  'cod.fees.none':
    'No fee agreement yet. Every line from this carrier will need review until one is added.',
  'cod.fees.col.version': 'Version',
  'cod.fees.col.period': 'In effect',
  'cod.fees.col.fixed': 'Fixed fee',
  'cod.fees.col.percent': 'Percent fee',
  'cod.fees.col.window': 'Settlement window',
  'cod.fees.periodOpen': 'From {from}',
  'cod.fees.periodClosed': '{from} to {to}',
  'cod.fees.days': '{count} days',
  'cod.fees.locked': 'Locked (used in a finalized statement)',
  'cod.fees.editable': 'Not yet used',
  'cod.fees.add': 'Add a version',
  'cod.fees.addIntro':
    'A new version applies from its start date. Earlier versions are never edited.',
  'cod.fees.fixed': 'Fixed fee per shipment (EGP)',
  'cod.fees.percent': 'Percent of collected amount',
  'cod.fees.percentHelp': 'Between 0 and 100, at most two decimals (for example 2.5).',
  'cod.fees.window': 'Settlement window (days)',
  'cod.fees.windowHelp': 'Days after delivery the carrier has to remit, 1 to 365.',
  'cod.fees.from': 'In effect from',
  'cod.fees.fromRequired': 'Choose the start date.',
  'cod.fees.note': 'Note (optional)',
  'cod.fees.addSubmit': 'Add version',
  'cod.fees.saved': 'Version {version} added.',

  /* ---------- Shipment settlement panel (order detail) ---------- */
  'cod.settle.title': 'COD settlement',
  'cod.settle.subtitle': 'What the carrier has remitted for this order, from finalized statements.',
  'cod.settle.noShipments': 'No shipments yet.',
  'cod.settle.expected': 'Expected remittance',
  'cod.settle.received': 'Received (finalized)',
  'cod.settle.fee': 'Fee',
  'cod.settle.feeVersion': '(agreement v{version})',
  'cod.settle.finalDeclared': 'Declared final',
  'cod.settle.unknownBecause': 'Expected amount unknown: {reasons}.',
  'cod.settle.provisional': 'Including statements not yet finalized: {status}, {amount}.',
  'cod.settle.overdue':
    'The settlement window has passed and nothing has been remitted for this shipment.',
  'cod.settle.counted': 'counted',
  'cod.settle.notYetCounted': 'not finalized yet',
  'cod.settle.notCounted': 'not counted until the adjustment is finalized',
  'cod.settle.open': 'Open statement',

  /* ---------- Order journey lane ---------- */
  'cod.journey.lane': 'COD settlement',
  'cod.journey.none': 'No shipment to settle yet',
  'cod.journey.received': 'Received {received} of {expected}',
  'cod.journey.provisional': 'More in statements not yet finalized',
} as const;
