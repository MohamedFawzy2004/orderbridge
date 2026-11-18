/**
 * Pilot KPI tiles on the Overview (FR-051, PRD §9, M7 D-1). Loaded with the Overview chunk, not the
 * first download: `pages/overview/kpis.ts` registers this bundle. Each definition names what is
 * counted, what is left out and the window, so a number is never shown without its meaning.
 */
export const enKpi = {
  'kpi.title': 'Pilot KPIs',
  'kpi.subtitle':
    'Computed on the server from every record in the workspace, not from a sample. Weeks run Saturday to Friday; times are in {zone} time.',
  'kpi.period': 'Reporting period',
  'kpi.period.current': 'This week / month',
  'kpi.period.previous': 'Last week / month',
  'kpi.demo': 'Fictional demo data',
  'kpi.failed': 'Could not load the KPIs. The rest of the page is unaffected.',
  'kpi.retry': 'Try again',

  'kpi.window.week': 'Week {from} – {to}',
  'kpi.window.month': '{month}',
  'kpi.window.live': 'Now, live',

  'kpi.insufficient': 'Insufficient data',
  'kpi.reason.NO_DATA': 'Nothing to count in this period yet.',
  'kpi.reason.NON_EGP_LINES':
    'Some lines are not in EGP, and amounts in different currencies are never added.',
  'kpi.reason.MISSING_EXPECTED_AMOUNT':
    'Some lines have no expected amount (no fee agreement applied), so the variance is unknown.',
  'kpi.restricted': 'Amount hidden for your role.',

  'kpi.ratio.hint': '{numerator} of {denominator}',
  'kpi.median.hint': 'Median of {count}',
  'kpi.amount.hint': '{count} lines · {percent} of the month’s expected remittance',
  'kpi.amount.hintNoPercent': '{count} lines',

  'kpi.duration.minutes': '{m} min',
  'kpi.duration.hours': '{h} h {m} min',
  'kpi.duration.days': '{d} d {h} h',

  'kpi.KPI-01': 'SLA attainment',
  'kpi.KPI-01.def':
    'Issues resolved in the week within their SLA, out of all resolved in the week. False positives are left out.',
  'kpi.KPI-02': 'Time to first action',
  'kpi.KPI-02.def':
    'Median time from an issue opening to its first action, for first actions in the week. Snoozed time is included.',
  'kpi.KPI-03': 'Unowned backlog',
  'kpi.KPI-03.def':
    'Open issues with no owner for more than 4 business hours, out of all open issues. Snoozed issues are left out.',
  'kpi.KPI-04': 'COD lines explained',
  'kpi.KPI-04.def':
    'Lines of statements finalized in the month that are matched or carry a review decision with a reason, out of all their lines. Should be 100 %.',
  'kpi.KPI-05': 'Unexplained COD variance',
  'kpi.KPI-05.def':
    'Total difference between paid and expected, per shipment, for lines imported in the month and waiting for review for more than 14 days. Disputed, duplicate and rejected lines are left out.',
  'kpi.KPI-06': 'Reconciliation cycle time',
  'kpi.KPI-06.def':
    'Median time from importing a statement to finalizing it, for statements finalized in the month.',
  'kpi.KPI-07': 'Return cycle time',
  'kpi.KPI-07.def':
    'Median time from a return request to closing it, for returns closed in the month. Cancelled returns are left out.',
  'kpi.KPI-08': 'Weekly active operators',
  'kpi.KPI-08.def':
    'Members who changed something in the week, out of all members. Viewers, sign-ins and read-only actions are left out.',
} as const;
