/**
 * Fictional preview data for "Nile Crafts Demo Store (fictional)". Every value is invented, but it
 * follows the real domain rules: the five state machines (order, shipment, exception, return,
 * reconciliation) stay separate; exception types carry the catalogue severities from
 * packages/contracts/src/exceptions.ts; SLA keeps running while an issue waits for someone and stops
 * only when it is resolved or closed; money is held as minor-unit strings. No COD reconciliation
 * data exists here because M5 has not been built.
 */

export type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';
export type Severity = 'S1' | 'S2' | 'S3' | 'S4';
export type ExceptionStatus =
  'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'WAITING_EXTERNAL' | 'RESOLVED' | 'CLOSED';
export type SlaState = 'breached' | 'dueSoon' | 'onTrack';

export interface QueueItem {
  number: number;
  type: string;
  typeLabel: string;
  category: 'Logistics' | 'Data' | 'Commercial' | 'Returns';
  severity: Severity;
  status: ExceptionStatus;
  title: string;
  assignee: string | null;
  sla: SlaState;
  /** Business time used out of the SLA budget, 0–1+ (above 1 = breached). */
  slaUsed: number;
  slaText: string;
  slaDue: string;
  order: number | null;
  tracking: string | null;
  carrier: string | null;
  opened: string;
  escalated?: boolean;
}

export const workspace = { name: 'Nile Crafts Demo Store (fictional)', zone: 'Cairo' };
export const me = { name: 'Salma Fictional', role: 'Operations manager', initials: 'SF' };
export const updatedAt = '09:42';

export const queue: QueueItem[] = [
  {
    number: 1042,
    type: 'DELIVERY_REVERSED',
    typeLabel: 'Delivery reversed by carrier',
    category: 'Logistics',
    severity: 'S1',
    status: 'ASSIGNED',
    title: 'Carrier reversed a delivered parcel',
    assignee: 'Karim Example',
    sla: 'breached',
    slaUsed: 1.35,
    slaText: '1 h 20 m over',
    slaDue: 'Thu 08:20',
    order: 10476,
    tracking: 'FXC-88213904',
    carrier: 'Fictional Courier',
    opened: 'Yesterday 15:10',
  },
  {
    number: 1038,
    type: 'LOST_PARCEL',
    typeLabel: 'Parcel lost',
    category: 'Logistics',
    severity: 'S1',
    status: 'OPEN',
    title: 'Carrier marked parcel as lost',
    assignee: null,
    sla: 'dueSoon',
    slaUsed: 0.82,
    slaText: '45 m left',
    slaDue: 'today 10:27',
    order: 10461,
    tracking: 'SMX-40021877',
    carrier: 'Sample Express',
    opened: 'Today 07:58',
  },
  {
    number: 1047,
    type: 'DELIVERY_FAILED',
    typeLabel: 'Delivery failed',
    category: 'Logistics',
    severity: 'S2',
    status: 'IN_PROGRESS',
    title: 'Delivery failed: customer unreachable',
    assignee: 'Salma Fictional',
    sla: 'dueSoon',
    slaUsed: 0.74,
    slaText: '1 h 50 m left',
    slaDue: 'today 11:32',
    order: 10482,
    tracking: 'FXC-88214450',
    carrier: 'Fictional Courier',
    opened: 'Yesterday 14:02',
  },
  {
    number: 1049,
    type: 'ORDERING_CONFLICT',
    typeLabel: 'Carrier events conflict',
    category: 'Data',
    severity: 'S2',
    status: 'OPEN',
    title: '“Delivered” arrived before “Out for delivery”',
    assignee: null,
    sla: 'onTrack',
    slaUsed: 0.31,
    slaText: '5 h 30 m left',
    slaDue: 'today 15:12',
    order: 10488,
    tracking: 'FXC-88214519',
    carrier: 'Fictional Courier',
    opened: 'Today 08:41',
  },
  {
    number: 1051,
    type: 'STUCK_IN_TRANSIT',
    typeLabel: 'Stuck in transit',
    category: 'Logistics',
    severity: 'S3',
    status: 'WAITING_EXTERNAL',
    title: 'No carrier update for 4 business days',
    assignee: 'Mona Sample',
    sla: 'onTrack',
    slaUsed: 0.46,
    slaText: '1 d 2 h left',
    slaDue: 'Sun 11:00',
    order: 10455,
    tracking: 'SMX-40021602',
    carrier: 'Sample Express',
    opened: 'Wed 10:05',
  },
  {
    number: 1053,
    type: 'RETURN_OVERDUE',
    typeLabel: 'Return overdue',
    category: 'Returns',
    severity: 'S3',
    status: 'ASSIGNED',
    title: 'Return RT-208 not received in 7 days',
    assignee: 'Mona Sample',
    sla: 'onTrack',
    slaUsed: 0.22,
    slaText: '1 d 5 h left',
    slaDue: 'Sun 14:00',
    order: 10430,
    tracking: null,
    carrier: null,
    opened: 'Today 09:00',
  },
  {
    number: 1054,
    type: 'UNMAPPED_STATUS',
    typeLabel: 'Unknown carrier status code',
    category: 'Data',
    severity: 'S3',
    status: 'OPEN',
    title: 'Status code “HLD-07” has no mapping',
    assignee: null,
    sla: 'onTrack',
    slaUsed: 0.08,
    slaText: '1 d 7 h left',
    slaDue: 'Sun 16:20',
    order: 10491,
    tracking: 'SMX-40022104',
    carrier: 'Sample Express',
    opened: 'Today 09:31',
  },
];

export const counts = {
  open: queue.length,
  breached: queue.filter((q) => q.sla === 'breached').length,
  dueSoon: queue.filter((q) => q.sla === 'dueSoon').length,
  onTrack: queue.filter((q) => q.sla === 'onTrack').length,
  unassigned: queue.filter((q) => q.assignee === null).length,
  mine: queue.filter((q) => q.assignee === me.name).length,
  waiting: queue.filter((q) => q.status === 'WAITING_EXTERNAL').length,
  s1: queue.filter((q) => q.severity === 'S1').length,
  snoozed: 1,
};

/** Other operational counts from existing list endpoints (shipments, returns). */
export const pulse = [
  {
    label: 'Shipments failed delivery',
    value: 3,
    hint: 'Last carrier update today',
    to: 'Shipments',
  },
  { label: 'Returns awaiting review', value: 2, hint: 'Eligibility review', to: 'Returns' },
  {
    label: 'Carrier files to finish',
    value: 1,
    hint: 'Preview not committed',
    to: 'Carrier import',
  },
];

/** EX-1047, the issue open in the workbench. Commands = what lifecycle.ts allows the assignee. */
export const focus = {
  item: queue[2]!,
  commands: ['Wait for someone…', 'Resolve…', 'Escalate…'],
  trigger: {
    at: 'Yesterday 14:02',
    carrierCode: 'DLV-FAIL-03',
    carrierText: 'Customer not answering phone',
    mappedTo: 'Delivery failed',
    source: 'Carrier status file · import IM-311',
    attempt: 'Attempt 1 of 3 (carrier policy)',
  },
  rule: 'Raised by rule DELIVERY_FAILED · auto-clears if the parcel is delivered',
  history: [
    { at: 'Today 09:15', who: 'Salma Fictional', what: 'Started work', note: null },
    {
      at: 'Today 09:14',
      who: 'Salma Fictional',
      what: 'Added a note',
      note: 'Called twice, no answer. Sent SMS asking for a delivery window.',
    },
    { at: 'Today 09:02', who: 'Salma Fictional', what: 'Claimed', note: null },
    { at: 'Yesterday 14:02', who: 'System', what: 'Opened from carrier event', note: null },
  ],
};

export type StepState = 'done' | 'current' | 'problem' | 'upcoming' | 'skipped';
export interface Lane {
  machine: string;
  current: string;
  meaning: Meaning;
  steps: { label: string; state: StepState; at?: string }[];
  note?: string;
}

/** Order #10482: four separate machines, each with its own exact state. */
export const journey: Lane[] = [
  {
    machine: 'Order',
    current: 'Fulfilled',
    meaning: 'done',
    steps: [
      { label: 'Confirmed', state: 'done', at: 'Mon 11:20' },
      { label: 'Processing', state: 'done', at: 'Mon 16:05' },
      { label: 'Fulfilled', state: 'current', at: 'Tue 10:40' },
      { label: 'Closed', state: 'upcoming' },
    ],
  },
  {
    machine: 'Shipment',
    current: 'Out for delivery',
    meaning: 'progress',
    steps: [
      { label: 'Created', state: 'done', at: 'Tue 10:40' },
      { label: 'Picked up', state: 'done', at: 'Tue 15:12' },
      { label: 'In transit', state: 'done', at: 'Wed 08:30' },
      { label: 'Out for delivery', state: 'done', at: 'Yesterday 08:40' },
      { label: 'Delivery failed', state: 'problem', at: 'Yesterday 14:02' },
      { label: 'Out for delivery', state: 'current', at: 'Today 08:55' },
      { label: 'Delivered', state: 'upcoming' },
    ],
  },
  {
    machine: 'Exception',
    current: 'In progress',
    meaning: 'attention',
    steps: [
      { label: 'Open', state: 'done', at: 'Yesterday 14:02' },
      { label: 'Assigned', state: 'done', at: 'Today 09:02' },
      { label: 'In progress', state: 'current', at: 'Today 09:15' },
      { label: 'Resolved', state: 'upcoming' },
    ],
    note: 'EX-1047 · SLA due today 11:32',
  },
  {
    machine: 'Return',
    current: 'No return',
    meaning: 'inactive',
    steps: [],
    note: 'Returns open only after delivery',
  },
];

export const order = {
  number: 10482,
  placed: 'Mon 10 Nov, 11:18',
  source: 'CSV import IM-305',
  payment: 'Cash on delivery',
  customer: { name: 'Hana Fictional', phone: '+20 1•• ••• •471', area: 'Giza, Dokki, ••••' },
  items: [
    {
      sku: 'NC-MUG-014',
      name: 'Hand-thrown mug, sand glaze',
      qty: 2,
      unit: '185.00',
      total: '370.00',
    },
    { sku: 'NC-TRY-002', name: 'Olive-wood serving tray', qty: 1, unit: '640.00', total: '640.00' },
  ],
  money: [
    { label: 'Items subtotal', value: 'EGP 1,010.00' },
    { label: 'Shipping charged to customer', value: 'EGP 65.00' },
    { label: 'Discount', value: '−EGP 50.00' },
    { label: 'Cash to collect on delivery', value: 'EGP 1,025.00', strong: true },
  ],
  shipmentEvents: [
    { at: 'Today 08:55', status: 'Out for delivery', code: 'OFD', source: 'Carrier file IM-318' },
    {
      at: 'Yesterday 14:02',
      status: 'Delivery failed',
      code: 'DLV-FAIL-03',
      source: 'Carrier file IM-311',
      problem: true,
    },
    {
      at: 'Yesterday 08:40',
      status: 'Out for delivery',
      code: 'OFD',
      source: 'Carrier file IM-311',
    },
    { at: 'Wed 08:30', status: 'In transit', code: 'HUB-IN', source: 'Carrier file IM-309' },
    { at: 'Tue 15:12', status: 'Picked up', code: 'PKP', source: 'Carrier file IM-307' },
    { at: 'Tue 10:40', status: 'Created', code: '—', source: 'Manual' },
  ],
};
