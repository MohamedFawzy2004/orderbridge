/**
 * Premium UI strings ("Hybrid Premium Control Tower", DESIGN_SYSTEM §9): shell, Operations overview,
 * Order Journey and the Action Center briefing. Spread into `en` so every key stays typed (ADR-0008).
 *
 * Wording rule: every number names what it counts and the data it came from. Nothing here claims
 * live tracking, forecasting or AI.
 */
export const enUi = {
  /* ---------- Shell ---------- */
  'shell.group.operate': 'Operate',
  'shell.group.workspace': 'Workspace',
  'shell.group.finance': 'Finance',
  'shell.tagline': 'Operations control tower',
  'shell.search.label': 'Search orders',
  'shell.search.placeholder': 'Order number, ID or customer',
  'shell.search.submit': 'Search orders',
  'shell.returnsToReview': 'Returns to review: {count}',
  'shell.workspaceLabel': 'Current workspace',
  'shell.openIssues': 'Open issues: {count}',
  'shell.openIssuesBreached': 'Open issues: {count}, past SLA: {breached}',

  /* ---------- Operations overview (SCR-04 operational snapshot) ---------- */
  'ov.title': 'Operations overview',
  'ov.eyebrow': 'Control tower',
  'ov.intro':
    'What needs attention across orders, shipments, issues and returns. Times are in {zone} time.',
  'ov.asOf': 'Data as of {time}',
  'ov.refresh': 'Refresh',
  'ov.refreshing': 'Refreshing…',
  'ov.scopeNote':
    'Below the pilot KPIs: counts from the lists and server totals for the shipment window. Each card says which records it counts and whether it is a sample.',
  'ov.unavailable': 'Not available for your role.',
  'ov.failed': 'Could not load this part. The rest of the page is unaffected.',
  'ov.retry': 'Try again',

  'ov.kpi.label': 'At a glance',
  'ov.kpi.openIssues': 'Open issues',
  'ov.kpi.openIssues.def': 'Not resolved or closed, in every queue you can see.',
  'ov.kpi.breached': 'Past SLA',
  'ov.kpi.breached.def': 'Open issues whose business-hours deadline has passed.',
  'ov.kpi.unassigned': 'Needs an owner',
  'ov.kpi.unassigned.def': 'Open issues nobody has claimed or been assigned.',
  'ov.kpi.returns': 'Returns to review',
  'ov.kpi.returns.def': 'Return requests waiting for an eligibility decision.',
  'ov.kpi.orders': 'Orders, last 7 days',
  'ov.kpi.orders.def': 'Orders placed in the last 7 days, any status.',

  'ov.sla.title': 'SLA compliance',
  'ov.sla.sub': 'Open issues by deadline state',
  'ov.sla.breached': 'Past SLA',
  'ov.sla.dueSoon': 'Due within 2 business hours',
  'ov.sla.onTrack': 'On track',
  'ov.sla.share': '{percent}% of open issues are within their deadline',
  'ov.sla.sample':
    'Due-soon and on-track come from the {count} most urgent open issues; the past-SLA total is exact.',
  'ov.sla.none': 'No open issues. Nothing is waiting on a deadline.',

  'ov.map.title': 'Operations map',
  'ov.map.sub': 'Where shipments sit in the delivery network, by carrier',
  'ov.map.sample':
    'The {count} most recently created shipments. Positions come from the latest stored carrier event, not live tracking.',
  'ov.map.sampleAll':
    'Every shipment ({count}). Positions come from the latest stored carrier event, not live tracking.',
  'ov.map.none': 'No shipments yet. Add one from an order or import carrier events.',
  'ov.map.carrier': 'Carrier',
  'ov.map.allCarriers': 'All carriers',
  'ov.map.otherCarriers': 'Other carriers',
  'ov.map.stage.prep': 'Preparing',
  'ov.map.stage.picked': 'Picked up',
  'ov.map.stage.transit': 'In transit',
  'ov.map.stage.out': 'Out for delivery',
  'ov.map.stage.delivered': 'Delivered',
  'ov.map.branch.failed': 'Delivery failed',
  'ov.map.branch.returning': 'Coming back',
  'ov.map.branch.stopped': 'Lost, cancelled or unknown',
  'ov.map.cell': '{carrier}, {stage}: {count}',
  'ov.map.withIssues': 'With open issues: {count}',
  'ov.map.branch.stoppedShort': 'Lost or stopped',
  'ov.map.legend': 'The main path follows delivery order; exceptions branch off below it.',

  'ov.exc.title': 'Exception mix',
  'ov.exc.sub': 'Open issues by category and severity',
  'ov.exc.byCategory': 'By category',
  'ov.exc.bySeverity': 'By severity',
  'ov.exc.col.severity': 'Severity',
  'ov.exc.col.open': 'Open',
  'ov.exc.col.breached': 'Past SLA',
  'ov.exc.col.noOwner': 'No owner',
  'ov.exc.sample': 'From the {count} most urgent open issues.',

  'ov.carrier.title': 'Carrier performance',
  'ov.carrier.sub': 'Outcome of the same shipments, per carrier',
  'ov.carrier.delivered': 'Delivered',
  'ov.carrier.failed': 'Failed now',
  'ov.carrier.issues': 'Open issues',
  'ov.carrier.shipments': 'Shipments',
  'ov.carrier.deliveredShare': '{percent}% delivered',
  'ov.carrier.note':
    'A share of these shipments, not a carrier success rate: shipments still moving count as not delivered.',

  'ov.ship.title': 'Shipment status',
  'ov.ship.sub': 'The same shipments by normalized status',

  'ov.ret.title': 'Returns overview',
  'ov.ret.sub': 'Every return in this workspace by stage (exact counts)',
  'ov.ret.total': 'Returns: {count}',

  'ov.orders.title': 'Order intake',
  'ov.orders.sub': 'Orders placed per day, last 7 days',
  'ov.orders.totalLabel': 'orders placed in these 7 days (exact)',
  'ov.orders.partial': 'Bars cover the latest {count} orders only; the 7-day total is exact.',
  'ov.orders.dayValue': '{day}: {count}',

  'ov.queue.title': 'Most urgent now',
  'ov.queue.sub': 'Top of the Action Center queue',
  'ov.queue.none': 'The queue is clear.',
  'ov.queue.all': 'Open the Action Center',

  /* ---------- Order Journey (order detail) ---------- */
  'oj.title': 'Order journey',
  'oj.sub': 'Each track keeps its own status; one never overwrites another.',
  'oj.lane.order': 'Order',
  'oj.lane.shipment': 'Shipment',
  'oj.lane.issues': 'Issues',
  'oj.lane.return': 'Return',
  'oj.current': 'Current',
  'oj.since': 'since {time}',
  'oj.stepState.done': 'passed',
  'oj.stepState.current': 'current',
  'oj.stepState.todo': 'not reached',
  'oj.stepState.problem': 'needs attention',
  'oj.noShipment': 'No shipment yet',
  'oj.noReturn': 'No return requested',
  'oj.noIssues': 'No open issues',
  'oj.issues': '{count} open',
  'oj.issuesBreached': '{count} past SLA',
  'oj.issuesHighest': 'Highest: {severity}',
  'oj.moreShipments': '+{count} more in Shipments below',
  'oj.moreReturns': '+{count} more in Returns below',
  'oj.offPath': 'Off the main path',
  'oj.tracking': 'Tracking {tracking}',
  'oj.returnNo': 'Return RT-{number}',
  'oj.attempts': 'Delivery attempts: {count}',
  'oj.unavailable': 'Not available for your role',
  'oj.loading': 'Loading this track…',

  /* ---------- Action Center briefing ---------- */
  'brief.title': 'Shift briefing',
  'brief.slaLabel': 'Open issues by SLA state',
  'brief.urgent': 'Most urgent',
  'brief.none': 'Nothing open. New issues appear here when rules or people raise them.',
  'brief.sample': 'Due-soon and on-track count the first {count} issues in the queue.',
} as const;
