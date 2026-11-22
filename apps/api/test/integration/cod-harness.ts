import { randomUUID } from 'node:crypto';
import { manualOrderBody } from '../fixtures/orders.js';
import { ORIGIN, type Client } from './harness.js';
import { addShipment, applyEvent, base, key, transitionOrder } from './m3-harness.js';

/** M5 COD test helpers. Fictional data only; amounts in piasters. */

const DAY = 24 * 60 * 60 * 1000;
export const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

/** Order fixture: COD due EGP 1,000.00 (100000 piasters). */
export const COD_DUE = 100_000n;

export const STATEMENT_MAPPING = {
  lineKey: 'statement_line_id',
  trackingNumber: 'tracking_number',
  collected: 'collected_amount',
  fee: 'fee',
  otherDeductions: 'other_deductions',
  netRemitted: 'net_remitted',
  currency: 'currency',
  finalSettlement: 'final_settlement',
} as const;

export interface StatementRow {
  key?: string;
  tracking: string;
  collected?: string;
  fee?: string;
  other?: string;
  net: string;
  currency?: string;
  final?: string;
}

export function statementCsv(rows: readonly StatementRow[]): string {
  const header = Object.values(STATEMENT_MAPPING).join(',');
  const lines = rows.map((row) =>
    [
      row.key ?? '',
      row.tracking,
      row.collected ?? '',
      row.fee ?? '',
      row.other ?? '',
      row.net,
      row.currency ?? 'EGP',
      row.final ?? '',
    ].join(','),
  );
  return `${[header, ...lines].join('\n')}\n`;
}

export async function addFeeAgreement(
  client: Client,
  ws: string,
  carrierAccountId: string,
  body: Partial<{
    fixedFeeMinor: string;
    percentFeeBps: number;
    effectiveFrom: string;
    settlementWindowDays: number;
    basedOnVersion: number;
  }> = {},
) {
  return client.post(
    `${base(ws)}/carrier-accounts/${carrierAccountId}/fee-agreements`,
    {
      fixedFeeMinor: '5000',
      percentFeeBps: 0,
      effectiveFrom: '2020-01-01',
      basedOnVersion: 0,
      ...body,
    },
    key(),
  );
}

/** A COD order whose only outbound shipment was delivered `deliveredDaysAgo` days ago. */
export async function deliveredCodShipment(
  owner: Client,
  ws: string,
  carrierAccountId: string,
  options: {
    body?: Record<string, unknown>;
    deliveredDaysAgo?: number;
    deliver?: boolean;
    tracking?: string;
  } = {},
) {
  const created = await owner.post(`${base(ws)}/orders`, manualOrderBody(options.body), key());
  if (created.status !== 201) throw new Error(`order failed ${created.status} ${created.text}`);
  let order = created.body.data;
  for (const to of ['CONFIRMED', 'PROCESSING']) {
    const res = await transitionOrder(owner, ws, order.id, to, order.version);
    if (res.status !== 200) throw new Error(`transition failed ${res.status} ${res.text}`);
    order = res.body.data;
  }
  const tracking = options.tracking ?? `FX${randomUUID().slice(0, 8).toUpperCase()}`;
  const shipment = await addShipment(owner, ws, order.id, carrierAccountId, tracking);
  const days = options.deliveredDaysAgo ?? 1;
  await applyEvent(ws, shipment.id, 'PICKED_UP', ago(days + 2));
  if (options.deliver !== false) {
    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', ago(days + 1));
    await applyEvent(ws, shipment.id, 'DELIVERED', ago(days));
  }
  return { order, shipment, tracking };
}

/** Upload → preview; returns the preview response. */
export async function previewStatement(
  client: Client,
  ws: string,
  carrierAccountId: string,
  csv: string,
  options: {
    headerTotalMinor?: string;
    extraQuery?: string;
    decimalStyle?: 'DOT' | 'COMMA';
    statementDate?: string;
  } = {},
) {
  const up = await client.agent
    .post(
      `${base(ws)}/cod/statement-imports?carrierAccountId=${carrierAccountId}&fileName=statement.csv${options.extraQuery ?? ''}`,
    )
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(csv, 'utf8'));
  if (up.status !== 201) throw new Error(`upload failed ${up.status} ${up.text}`);
  const path = `${base(ws)}/cod/statement-imports/${up.body.data.id}`;
  const preview = await client.post(`${path}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: up.body.data.detectedDelimiter,
    decimalStyle: options.decimalStyle ?? 'DOT',
    mapping: STATEMENT_MAPPING,
    ...(options.headerTotalMinor ? { headerTotalMinor: options.headerTotalMinor } : {}),
    ...(options.statementDate ? { statementDate: options.statementDate } : {}),
    expectedVersion: up.body.data.version,
  });
  return { path, preview };
}

/** Upload → preview → commit; returns the committed statement id. */
export async function importStatement(
  client: Client,
  ws: string,
  carrierAccountId: string,
  csv: string,
  options: { headerTotalMinor?: string; extraQuery?: string; statementDate?: string } = {},
): Promise<string> {
  const { path, preview } = await previewStatement(client, ws, carrierAccountId, csv, options);
  if (preview.status !== 200) throw new Error(`preview failed ${preview.status} ${preview.text}`);
  const commit = await client.post(
    `${path}/commit`,
    {
      previewRevision: preview.body.data.previewRevision,
      expectedVersion: preview.body.data.version,
    },
    key(),
  );
  if (commit.status !== 200) throw new Error(`commit failed ${commit.status} ${commit.text}`);
  return commit.body.data.statementId as string;
}

export async function getStatement(client: Client, ws: string, statementId: string) {
  const res = await client.get(`${base(ws)}/cod/statements/${statementId}`);
  if (res.status !== 200) throw new Error(`statement failed ${res.status} ${res.text}`);
  return res.body.data;
}

export async function linesOf(client: Client, ws: string, statementId: string) {
  const res = await client.get(`${base(ws)}/cod/statements/${statementId}/lines?limit=200`);
  if (res.status !== 200) throw new Error(`lines failed ${res.status} ${res.text}`);
  return res.body.data as {
    id: string;
    lineNo: number;
    matchingStatus: string;
    reasonCodes: string[];
    allocatedMinor: string;
    version: number;
    shipment: { id: string } | null;
    expected: { remittanceMinor: string; remainingBeforeMinor: string | null } | null;
  }[];
}

export async function decide(
  client: Client,
  ws: string,
  line: { id: string; version: number },
  action: string,
  extra: Record<string, unknown> = {},
) {
  return client.post(
    `${base(ws)}/cod/lines/${line.id}/decision`,
    {
      action,
      reason: 'Checked against the carrier portal',
      expectedVersion: line.version,
      ...extra,
    },
    key(),
  );
}

export async function review(
  client: Client,
  ws: string,
  statementId: string,
  action: string,
  expectedVersion: number,
  comment?: string,
) {
  return client.post(
    `${base(ws)}/cod/statements/${statementId}/review`,
    { action, expectedVersion, ...(comment ? { comment } : {}) },
    key(),
  );
}

/** DRAFT → IN_REVIEW → APPROVED → FINALIZED with the importer (`owner`) and another approver. */
export async function finalize(owner: Client, approver: Client, ws: string, statementId: string) {
  let statement = await getStatement(owner, ws, statementId);
  for (const [client, action] of [
    [owner, 'SUBMIT'],
    [approver, 'APPROVE'],
    [owner, 'FINALIZE'],
  ] as const) {
    const res = await review(client, ws, statementId, action, statement.version);
    if (res.status !== 200) throw new Error(`${action} failed ${res.status} ${res.text}`);
    statement = res.body.data;
  }
  return statement;
}

export async function settlementOf(client: Client, ws: string, shipmentId: string) {
  const res = await client.get(`${base(ws)}/shipments/${shipmentId}/settlement`);
  if (res.status !== 200) throw new Error(`settlement failed ${res.status} ${res.text}`);
  return res.body.data as {
    settlement: { status: string; allocatedMinor: string };
    provisional: { status: string; allocatedMinor: string };
    expected: { remittanceMinor: string } | null;
    expectationReasons: string[];
  };
}
