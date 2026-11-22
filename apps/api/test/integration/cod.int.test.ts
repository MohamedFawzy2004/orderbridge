import { describe, expect, it } from 'vitest';
import { COD_CONSUMER } from '../../src/modules/cod/index.js';
import { lockStatementInTx } from '../../src/modules/cod/matching.js';
import { replayMissedDeliveries } from '../../src/worker/runtime.js';
import {
  addMember,
  makeApp,
  signedInUser,
  testDb,
  withAppRole,
  workerTestDb,
  workspaceWithRoles,
} from './harness.js';
import {
  applyEvent,
  base,
  createCarrier,
  exceptionsOfType,
  key,
  makeWorker,
} from './m3-harness.js';
import {
  addFeeAgreement,
  ago,
  decide,
  deliveredCodShipment,
  finalize,
  getStatement,
  importStatement,
  linesOf,
  previewStatement,
  review,
  settlementOf,
  statementCsv,
} from './cod-harness.js';

/**
 * M5 COD reconciliation (FR-037 … FR-044, T-001 … T-020, T-063) against a real PostgreSQL database.
 * Fictional data only. Order fixture: COD due EGP 1,000.00; default agreement: fixed EGP 50.00, 0 bps,
 * so the expected remittance is EGP 950.00 (95000 piasters).
 */

async function setup(options: { agreement?: boolean } = {}) {
  const t = makeApp();
  const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
  const finance = members.FINANCE;
  const carrier = await createCarrier(owner, ws);
  if (options.agreement !== false) {
    const res = await addFeeAgreement(finance, ws, carrier);
    if (res.status !== 201) throw new Error(`agreement failed ${res.status} ${res.text}`);
  }
  return { t, ws, owner, finance, members, carrier };
}

const NL = String.fromCharCode(10);

describe('fee agreements (FR-037, DR-052 b)', () => {
  it('versions are append-only, optimistic and closed for finalized periods', async () => {
    const { ws, owner, finance, members, carrier } = await setup({ agreement: false });

    const ops = await addFeeAgreement(members.OPERATIONS_MANAGER, ws, carrier);
    expect(ops.status).toBe(403);

    const v1 = await addFeeAgreement(finance, ws, carrier, { fixedFeeMinor: '5000' });
    expect(v1.status).toBe(201);
    expect(v1.body.data).toMatchObject({ version: 1, fixedFeeMinor: '5000', lockedAt: null });

    const stale = await addFeeAgreement(finance, ws, carrier, { basedOnVersion: 0 });
    expect(stale.status).toBe(409);

    const sameDay = await addFeeAgreement(owner, ws, carrier, { basedOnVersion: 1 });
    expect(sameDay.status).toBe(422);
    expect(JSON.stringify(sameDay.body)).toContain('DATE_TAKEN');

    const v2 = await addFeeAgreement(owner, ws, carrier, {
      basedOnVersion: 1,
      effectiveFrom: '2020-06-01',
      percentFeeBps: 150,
    });
    expect(v2.status).toBe(201);

    const list = await finance.get(`${base(ws)}/carrier-accounts/${carrier}/fee-agreements`);
    expect(list.status).toBe(200);
    expect(list.body.data.map((row: { version: number }) => row.version)).toEqual([2, 1]);
    expect(list.body.data[1].effectiveTo).toBe('2020-05-31');
    expect(list.body.data[0].effectiveTo).toBeNull();

    // A version row is never edited in place, even by the application role.
    await expect(
      withAppRole((client) =>
        client.query(`UPDATE "fee_agreements" SET "fixed_fee_minor" = 1 WHERE "id" = $1`, [
          v1.body.data.id,
        ]),
      ),
    ).rejects.toThrow(/immutable|permission denied/);
  });
});

describe('statement import (FR-038, T-019)', () => {
  it('parses exact amounts and refuses a file with any invalid row', async () => {
    const { ws, finance, carrier } = await setup();
    const csv = statementCsv([
      { key: 'L1', tracking: 'FXNOPE0001', collected: '1000.00', fee: '50', net: '950.00' },
      { key: 'L2', tracking: 'FXNOPE0002', net: '950.005' },
      { key: 'L1', tracking: 'FXNOPE0003', net: '1.00' },
    ]);
    const { path, preview } = await previewStatement(finance, ws, carrier, csv);
    expect(preview.status).toBe(200);
    expect(preview.body.data.counts).toMatchObject({ rows: 3, invalid: 2 });
    const rows = await finance.get(`${path}/rows?filter=PROBLEMS`);
    expect(rows.status).toBe(200);
    const codes = rows.body.data.flatMap((row: { errors: { code: string }[] }) =>
      row.errors.map((error) => error.code),
    );
    expect(codes).toContain('TOO_MANY_DECIMALS');
    const ok = rows.body.data.find((row: { rowNo: number }) => row.rowNo === 1);
    expect(ok).toBeUndefined();

    const commit = await finance.post(
      `${path}/commit`,
      {
        previewRevision: preview.body.data.previewRevision,
        expectedVersion: preview.body.data.version,
      },
      key(),
    );
    expect(commit.status).toBe(422);
    expect(JSON.stringify(commit.body)).toContain('IMPORT_HAS_PROBLEMS');
    const count = await testDb().codStatement.count({ where: { workspaceId: ws } });
    expect(count).toBe(0);
  });

  it('reads comma decimals with a semicolon delimiter as exact piasters', async () => {
    const { ws, finance, carrier } = await setup();
    const csv =
      'statement_line_id;tracking_number;collected_amount;fee;other_deductions;net_remitted;currency;final_settlement' +
      NL +
      'C1;FXNOPE0004;;50,00;;950,25;EGP;' +
      NL;
    const { preview } = await previewStatement(finance, ws, carrier, csv, {
      decimalStyle: 'COMMA',
    });
    expect(preview.status).toBe(200);
    expect(preview.body.data.detectedDelimiter).toBe(';');
    expect(preview.body.data.counts.invalid).toBe(0);
    expect(preview.body.data.linesTotalMinor).toBe('95025');
  });

  it('only OWNER and FINANCE import; VIEWER and OPERATIONS_MANAGER are refused', async () => {
    const { ws, members, carrier } = await setup();
    const csv = statementCsv([{ tracking: 'FXNOPE0005', net: '1.00' }]);
    for (const role of ['OPERATIONS_MANAGER', 'VIEWER', 'SUPPORT_AGENT'] as const) {
      await expect(previewStatement(members[role], ws, carrier, csv)).rejects.toThrow(
        /upload failed 403/,
      );
    }
  });
});

describe('strict matching (FR-039, T-001 … T-012)', () => {
  it('matches an exact payment and nothing else (T-001)', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'A1', tracking: tracking.toLowerCase(), fee: '50.00', net: '950.00' }]),
    );
    const [line] = await linesOf(finance, ws, statementId);
    expect(line).toMatchObject({
      matchingStatus: 'MATCHED',
      reasonCodes: [],
      allocatedMinor: '95000',
      shipment: { id: shipment.id },
      expected: { remittanceMinor: '95000', remainingBeforeMinor: '95000' },
    });
    const settlement = await settlementOf(finance, ws, shipment.id);
    expect(settlement.expected?.remittanceMinor).toBe('95000');
    expect(settlement.provisional).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });
    // Not finalized yet: the final view counts nothing (F-04).
    expect(settlement.settlement).toEqual({ status: 'NOT_RECEIVED', allocatedMinor: '0' });
  });

  it('sends every ambiguous or unsafe line to NEEDS_REVIEW with all its reasons (T-002, T-003, T-008, T-009, T-011, T-014, T-015, T-016)', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const short = await deliveredCodShipment(owner, ws, carrier);
    const over = await deliveredCodShipment(owner, ws, carrier);
    const feeOff = await deliveredCodShipment(owner, ws, carrier);
    const transit = await deliveredCodShipment(owner, ws, carrier, { deliver: false });
    const usd = await deliveredCodShipment(owner, ws, carrier);
    const taxed = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'S1', tracking: short.tracking, net: '900.00' },
        { key: 'S2', tracking: over.tracking, net: '1000.00' },
        { key: 'S3', tracking: feeOff.tracking, fee: '40.00', net: '950.00' },
        { key: 'S4', tracking: transit.tracking, net: '950.00' },
        { key: 'S5', tracking: usd.tracking, net: '950.00', currency: 'USD' },
        { key: 'S6', tracking: 'FXDOESNOTEXIST', net: '950.00' },
        { key: 'S7', tracking: '', net: '950.00' },
        { key: 'S8', tracking: taxed.tracking, other: '14.00', net: '936.00' },
        { key: 'S9', tracking: short.tracking, net: '0.00' },
        { key: 'S10', tracking: over.tracking, net: '-50.00' },
      ]),
    );
    const lines = await linesOf(finance, ws, statementId);
    const reasons = Object.fromEntries(lines.map((line) => [line.lineNo, line.reasonCodes]));
    for (const line of lines) {
      expect(line.matchingStatus).toBe('NEEDS_REVIEW');
      expect(line.allocatedMinor).toBe('0');
    }
    expect(reasons[1]).toEqual(['AMOUNT_SHORT']);
    expect(reasons[2]).toEqual(['AMOUNT_OVER']);
    expect(reasons[3]).toEqual(['FEE_MISMATCH']);
    expect(reasons[4]).toContain('STATUS_NOT_COLLECTED');
    expect(reasons[5]).toContain('CURRENCY_MISMATCH');
    expect(reasons[6]).toEqual(['TRACKING_NOT_FOUND']);
    expect(reasons[7]).toEqual(['MISSING_IDENTIFIER']);
    expect(reasons[8]).toContain('UNCONFIGURED_DEDUCTION');
    expect(reasons[9]).toContain('ZERO_AMOUNT');
    expect(reasons[10]).toContain('NEGATIVE_AMOUNT');
  });

  it('never assumes a fee: no agreement in force → FEE_UNKNOWN and EXPECTATION_UNKNOWN (T-004)', async () => {
    const { ws, owner, finance, carrier } = await setup({ agreement: false });
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'F1', tracking, net: '950.00' }]),
    );
    const [line] = await linesOf(finance, ws, statementId);
    expect(line?.matchingStatus).toBe('NEEDS_REVIEW');
    expect(line?.reasonCodes).toEqual(['FEE_UNKNOWN']);
    expect(line?.expected).toBeNull();
    const settlement = await settlementOf(finance, ws, shipment.id);
    expect(settlement.provisional.status).toBe('EXPECTATION_UNKNOWN');
    expect(settlement.expectationReasons).toEqual(['FEE_UNKNOWN']);

    const accept = await decide(finance, ws, line!, 'ACCEPT_DISCREPANCY');
    expect(accept.status).toBe(422);
    expect(JSON.stringify(accept.body)).toContain('EXPECTATION_UNKNOWN');
    const forced = await decide(finance, ws, line!, 'MATCH', { shipmentId: shipment.id });
    expect(forced.status).toBe(422);
    expect(JSON.stringify(forced.body)).toContain('EXPECTATION_UNKNOWN');
  });

  it('flags duplicates across statements and inside one file, and never counts them (T-006)', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const a = await deliveredCodShipment(owner, ws, carrier);
    const b = await deliveredCodShipment(owner, ws, carrier);
    const first = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'D1', tracking: a.tracking, net: '950.00' }]),
    );
    expect((await linesOf(finance, ws, first))[0]?.matchingStatus).toBe('MATCHED');

    const second = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'D1', tracking: a.tracking, net: '950.00' },
        { tracking: b.tracking, net: '950.00' },
        { tracking: b.tracking, net: '950.00' },
      ]),
    );
    const lines = await linesOf(finance, ws, second);
    expect(lines[0]?.reasonCodes).toContain('DUPLICATE_LINE');
    expect(lines[0]?.allocatedMinor).toBe('0');
    expect(lines[1]?.matchingStatus).toBe('MATCHED');
    expect(lines[2]?.reasonCodes).toContain('DUPLICATE_LINE');
    const settlementA = await settlementOf(finance, ws, a.shipment.id);
    expect(settlementA.provisional).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });
    const settlementB = await settlementOf(finance, ws, b.shipment.id);
    expect(settlementB.provisional).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });

    const accept = await decide(finance, ws, lines[0]!, 'ACCEPT_DISCREPANCY');
    expect(accept.status).toBe(422);
    expect(JSON.stringify(accept.body)).toContain('DUPLICATE_LINE');
  });

  it('refuses the same file twice unless it is imported as a correction', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { tracking } = await deliveredCodShipment(owner, ws, carrier);
    const csv = statementCsv([{ key: 'T1', tracking, net: '950.00' }]);
    const first = await importStatement(finance, ws, carrier, csv);
    const { path, preview } = await previewStatement(finance, ws, carrier, csv);
    expect(preview.body.data.alreadyCommittedStatementId).toBe(first);
    const commit = await finance.post(
      `${path}/commit`,
      {
        previewRevision: preview.body.data.previewRevision,
        expectedVersion: preview.body.data.version,
      },
      key(),
    );
    expect(commit.status).toBe(409);
  });

  it('flags every line when the header total disagrees with the lines', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'H1', tracking, net: '950.00' }]),
      { headerTotalMinor: '100000' },
    );
    const statement = await getStatement(finance, ws, statementId);
    expect(statement.headerTotalMinor).toBe('100000');
    expect(statement.linesTotalMinor).toBe('95000');
    const [line] = await linesOf(finance, ws, statementId);
    expect(line?.reasonCodes).toEqual(['STATEMENT_TOTAL_MISMATCH']);
  });

  it('settles a shipment paid across two statements (T-005 partial then remainder)', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const first = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'P1', tracking, net: '500.00' }]),
    );
    const [part] = await linesOf(finance, ws, first);
    expect(part?.reasonCodes).toEqual(['AMOUNT_SHORT']);
    const accepted = await decide(finance, ws, part!, 'ACCEPT_DISCREPANCY');
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({
      matchingStatus: 'MATCHED',
      decision: 'ACCEPT_DISCREPANCY',
      allocatedMinor: '50000',
    });
    expect((await settlementOf(finance, ws, shipment.id)).provisional.status).toBe('PARTIAL');

    const second = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'P2', tracking, net: '450.00' }]),
    );
    const [rest] = await linesOf(finance, ws, second);
    expect(rest).toMatchObject({
      matchingStatus: 'MATCHED',
      expected: { remainingBeforeMinor: '45000' },
    });
    expect((await settlementOf(finance, ws, shipment.id)).provisional).toEqual({
      status: 'COMPLETE',
      allocatedMinor: '95000',
    });
  });
});

describe('final statuses, identity scope and corrections (T-002, T-003, T-007, T-012)', () => {
  it('a short payout marked final is SHORT_PAID and an accepted overpayment OVERPAID, with no write-off', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const short = await deliveredCodShipment(owner, ws, carrier);
    const over = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'F1', tracking: short.tracking, net: '900.00' },
        { key: 'F2', tracking: over.tracking, net: '980.00' },
      ]),
    );
    const [shortLine, overLine] = await linesOf(finance, ws, statementId);
    expect(shortLine?.reasonCodes).toEqual(['AMOUNT_SHORT']);
    expect(overLine?.reasonCodes).toEqual(['AMOUNT_OVER']);
    const markFinal = await decide(finance, ws, shortLine!, 'MARK_FINAL_SETTLEMENT');
    expect(markFinal.status, markFinal.text).toBe(200);
    expect(markFinal.body.data.allocatedMinor).toBe('90000');
    const accept = await decide(finance, ws, overLine!, 'ACCEPT_DISCREPANCY');
    expect(accept.status, accept.text).toBe(200);
    expect(accept.body.data.allocatedMinor).toBe('98000');
    await finalize(finance, owner, ws, statementId);

    expect((await settlementOf(finance, ws, short.shipment.id)).settlement).toEqual({
      status: 'SHORT_PAID',
      allocatedMinor: '90000',
    });
    expect((await settlementOf(finance, ws, over.shipment.id)).settlement).toEqual({
      status: 'OVERPAID',
      allocatedMinor: '98000',
    });
    // Nothing is written off or refunded automatically.
    const adjustments = await finance.get(`${base(ws)}/cod/adjustments`);
    expect(adjustments.status).toBe(200);
    expect(adjustments.body.data).toHaveLength(0);
  });

  it('the same tracking number under another carrier or workspace matches only its own shipment', async () => {
    const one = await setup();
    const otherCarrier = await createCarrier(one.owner, one.ws);
    const agreement = await addFeeAgreement(one.finance, one.ws, otherCarrier);
    expect(agreement.status).toBe(201);
    const two = await setup();
    const tracking = 'FXSAME0001';
    const a = await deliveredCodShipment(one.owner, one.ws, one.carrier, { tracking });
    const b = await deliveredCodShipment(one.owner, one.ws, otherCarrier, { tracking });
    const c = await deliveredCodShipment(two.owner, two.ws, two.carrier, { tracking });
    const csv = statementCsv([{ key: 'S1', tracking, net: '950.00' }]);

    for (const [client, ws, carrier, shipmentId] of [
      [one.finance, one.ws, otherCarrier, b.shipment.id],
      [one.finance, one.ws, one.carrier, a.shipment.id],
      [two.finance, two.ws, two.carrier, c.shipment.id],
    ] as const) {
      const statementId = await importStatement(client, ws, carrier, csv);
      const [line] = await linesOf(client, ws, statementId);
      expect(line).toMatchObject({ matchingStatus: 'MATCHED', shipment: { id: shipmentId } });
    }
    for (const [client, ws, shipmentId] of [
      [one.finance, one.ws, a.shipment.id],
      [one.finance, one.ws, b.shipment.id],
      [two.finance, two.ws, c.shipment.id],
    ] as const) {
      expect((await settlementOf(client, ws, shipmentId)).provisional).toEqual({
        status: 'COMPLETE',
        allocatedMinor: '95000',
      });
    }
  });

  it('a corrected statement is appended; the original stays finalized and nothing counts twice', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const csv = statementCsv([{ key: 'R1', tracking, net: '950.00' }]);
    const original = await importStatement(finance, ws, carrier, csv);
    await finalize(finance, owner, ws, original);
    const before = await linesOf(finance, ws, original);

    const corrected = await importStatement(finance, ws, carrier, csv, {
      extraQuery: `&correctsStatementId=${original}`,
    });
    expect(corrected).not.toBe(original);
    expect((await getStatement(finance, ws, corrected)).correctsStatementId).toBe(original);
    const [line] = await linesOf(finance, ws, corrected);
    expect(line?.reasonCodes).toContain('DUPLICATE_LINE');
    expect(line?.allocatedMinor).toBe('0');

    expect(await linesOf(finance, ws, original)).toEqual(before);
    expect((await getStatement(finance, ws, original)).reviewStatus).toBe('FINALIZED');
    expect((await settlementOf(finance, ws, shipment.id)).settlement).toEqual({
      status: 'COMPLETE',
      allocatedMinor: '95000',
    });
  });
});

describe('line decisions (FR-041)', () => {
  it('manual matches are capped at the line amount and same-carrier only', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const target = await deliveredCodShipment(owner, ws, carrier);
    const otherCarrier = await createCarrier(owner, ws);
    const foreign = await deliveredCodShipment(owner, ws, otherCarrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'M1', tracking: 'FXTYPO0001', net: '950.00' }]),
    );
    const [line] = await linesOf(finance, ws, statementId);
    expect(line?.reasonCodes).toEqual(['TRACKING_NOT_FOUND']);

    const tooMuch = await decide(finance, ws, line!, 'MATCH', {
      shipmentId: target.shipment.id,
      amountMinor: '95001',
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('OVER_ALLOCATION');

    const wrongCarrier = await decide(finance, ws, line!, 'MATCH', {
      shipmentId: foreign.shipment.id,
    });
    expect(wrongCarrier.status).toBe(422);
    expect(JSON.stringify(wrongCarrier.body)).toContain('SHIPMENT_NOT_OF_CARRIER');

    const ok = await decide(finance, ws, line!, 'MATCH', { shipmentId: target.shipment.id });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ decision: 'MANUAL_MATCH', allocatedMinor: '95000' });

    const stale = await decide(finance, ws, line!, 'REJECT');
    expect(stale.status).toBe(409);

    const undone = await decide(owner, ws, ok.body.data, 'UNMATCH');
    expect(undone.status).toBe(200);
    expect(undone.body.data).toMatchObject({ matchingStatus: 'UNMATCHED', allocatedMinor: '0' });
  });

  it('submit is blocked until every line is matched or decided', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'B1', tracking, net: '950.00' },
        { key: 'B2', tracking: 'FXNOTHERE01', net: '10.00' },
      ]),
    );
    let statement = await getStatement(finance, ws, statementId);
    expect(statement.submitBlockers).toEqual(['LINES_UNDECIDED']);
    const blocked = await review(finance, ws, statementId, 'SUBMIT', statement.version);
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toContain('LINES_UNDECIDED');

    const lines = await linesOf(finance, ws, statementId);
    const rejected = await decide(finance, ws, lines[1]!, 'REJECT');
    expect(rejected.status).toBe(200);
    statement = await getStatement(finance, ws, statementId);
    expect(statement.submitBlockers).toEqual([]);
    const submitted = await review(finance, ws, statementId, 'SUBMIT', statement.version);
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.reviewStatus).toBe('IN_REVIEW');

    const late = await decide(finance, ws, lines[1]!, 'UNMATCH', {
      expectedVersion: rejected.body.data.version,
    });
    expect(late.status).toBe(409);
    const dispute = await decide(finance, ws, lines[0]!, 'DISPUTE');
    expect(dispute.status).toBe(200);
    expect(dispute.body.data.disputedAt).not.toBeNull();
  });
});

describe('review, approval and finalization (FR-043, DR-006, T-013 … T-018)', () => {
  it('separates duties, finalizes with a snapshot and locks the agreement', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'R1', tracking, net: '950.00' }]),
    );
    let statement = await getStatement(finance, ws, statementId);
    const submitted = await review(finance, ws, statementId, 'SUBMIT', statement.version);
    expect(submitted.status).toBe(200);
    statement = submitted.body.data;

    const self = await review(finance, ws, statementId, 'APPROVE', statement.version);
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('SEPARATION_OF_DUTIES');

    const returned = await review(owner, ws, statementId, 'RETURN', statement.version);
    expect(returned.status).toBe(422);

    const approved = await review(owner, ws, statementId, 'APPROVE', statement.version);
    expect(approved.status).toBe(200);
    expect(approved.body.data.approvedBy.id).toBe(owner.userId);

    const finalized = await review(
      finance,
      ws,
      statementId,
      'FINALIZE',
      approved.body.data.version,
    );
    expect(finalized.status).toBe(200);
    expect(finalized.body.data.reviewStatus).toBe('FINALIZED');
    expect(finalized.body.data.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);

    const settlement = await settlementOf(finance, ws, shipment.id);
    expect(settlement.settlement).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });

    const agreements = await finance.get(`${base(ws)}/carrier-accounts/${carrier}/fee-agreements`);
    expect(agreements.body.data[0].lockedAt).not.toBeNull();
    const backdated = await addFeeAgreement(finance, ws, carrier, {
      basedOnVersion: 1,
      effectiveFrom: '2021-01-01',
    });
    expect(backdated.status).toBe(422);
    expect(JSON.stringify(backdated.body)).toContain('COVERS_FINALIZED_PERIOD');

    const events = await finance.get(`${base(ws)}/cod/statements/${statementId}/review-events`);
    expect(events.body.data.map((row: { action: string }) => row.action)).toEqual([
      'SUBMIT',
      'APPROVE',
      'FINALIZE',
    ]);

    // T-017 / T-018: the database itself refuses edits to finalized money facts.
    const db = testDb();
    const line = await db.codStatementLine.findFirstOrThrow({ where: { statementId } });
    await expect(
      withAppRole((client) =>
        client.query(`UPDATE "cod_statement_lines" SET "net_remitted_minor" = 1 WHERE "id" = $1`, [
          line.id,
        ]),
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      withAppRole((client) =>
        client.query(
          `UPDATE "cod_statement_lines" SET "matching_status" = 'REJECTED' WHERE "id" = $1`,
          [line.id],
        ),
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      withAppRole((client) =>
        client.query(`UPDATE "cod_statements" SET "review_status" = 'DRAFT' WHERE "id" = $1`, [
          statementId,
        ]),
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      withAppRole((client) =>
        client.query(`DELETE FROM "cod_allocations" WHERE "statement_id" = $1`, [statementId]),
      ),
    ).rejects.toThrow(/DRAFT|permission denied/);
    await expect(
      withAppRole((client) =>
        client.query(`DELETE FROM "cod_review_events" WHERE "statement_id" = $1`, [statementId]),
      ),
    ).rejects.toThrow(/append-only|permission denied/);
  });

  it('two concurrent approvals have exactly one effect (T-013)', async () => {
    const { t, ws, owner, finance, carrier } = await setup();
    const second = await signedInUser(t, 'finance2');
    await addMember(t, owner, ws, second, 'FINANCE');
    const { tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'C1', tracking, net: '950.00' }]),
    );
    const statement = await getStatement(finance, ws, statementId);
    const submitted = await review(finance, ws, statementId, 'SUBMIT', statement.version);
    const version = submitted.body.data.version as number;
    const results = await Promise.all([
      review(owner, ws, statementId, 'APPROVE', version),
      review(second, ws, statementId, 'APPROVE', version),
    ]);
    const statuses = results.map((res) => res.status).sort();
    expect(statuses[0]).toBe(200);
    expect([409]).toContain(statuses[1]);
    const events = await testDb().codReviewEvent.count({
      where: { statementId, action: 'APPROVE' },
    });
    expect(events).toBe(1);
  });

  it('concurrent manual matches never exceed the line amount (T-020 at the database)', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const a = await deliveredCodShipment(owner, ws, carrier);
    const b = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'Q1', tracking: 'FXBULK0001', net: '950.00' }]),
    );
    const [line] = await linesOf(finance, ws, statementId);
    const results = await Promise.all([
      decide(finance, ws, line!, 'MATCH', { shipmentId: a.shipment.id, amountMinor: '60000' }),
      decide(owner, ws, line!, 'MATCH', { shipmentId: b.shipment.id, amountMinor: '60000' }),
    ]);
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    const sum = await testDb().codAllocation.aggregate({
      where: { lineId: line!.id },
      _sum: { amountMinor: true },
    });
    expect(sum._sum.amountMinor).toBe(60000n);
  });
});

describe('adjustments (FR-042, C5)', () => {
  it('a finalized carrier correction reverses the shipment and marks the statement corrected', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'J1', tracking, net: '950.00' }]),
    );
    await finalize(finance, owner, ws, statementId);
    const [line] = await linesOf(finance, ws, statementId);

    const zero = await finance.post(
      `${base(ws)}/cod/adjustments`,
      { shipmentId: shipment.id, amountMinor: '0', reasonCode: 'CARRIER_REVERSAL', note: 'x' },
      key(),
    );
    expect(zero.status).toBe(422);

    const created = await finance.post(
      `${base(ws)}/cod/adjustments`,
      {
        shipmentId: shipment.id,
        originalLineId: line!.id,
        amountMinor: '-95000',
        reasonCode: 'CARRIER_REVERSAL',
        note: 'Carrier reversed the delivery after payout',
      },
      key(),
    );
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ source: 'CARRIER_CORRECTION', status: 'DRAFT' });
    const id = created.body.data.id as string;
    // F-04: an adjustment that is not finalized changes neither figure.
    const pending = await settlementOf(finance, ws, shipment.id);
    expect(pending.settlement).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });
    expect(pending.provisional).toEqual({ status: 'COMPLETE', allocatedMinor: '95000' });
    const act = (client: typeof owner, action: string, version: number) =>
      client.post(
        `${base(ws)}/cod/adjustments/${id}/review`,
        { action, expectedVersion: version },
        key(),
      );
    const submitted = await act(finance, 'SUBMIT', created.body.data.version);
    expect(submitted.status).toBe(200);
    const self = await act(finance, 'APPROVE', submitted.body.data.version);
    expect(self.status).toBe(403);
    const approved = await act(owner, 'APPROVE', submitted.body.data.version);
    expect(approved.status).toBe(200);
    const done = await act(finance, 'FINALIZE', approved.body.data.version);
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('FINALIZED');

    const statement = await getStatement(finance, ws, statementId);
    expect(statement.reviewStatus).toBe('CORRECTED_BY_ADJUSTMENT');
    const settlement = await settlementOf(finance, ws, shipment.id);
    expect(settlement.settlement).toEqual({ status: 'REVERSED', allocatedMinor: '0' });

    const discard = await act(finance, 'DISCARD', done.body.data.version);
    expect(discard.status).toBe(409);
  });
});

describe('export, scope and tenant isolation (T-063, FR-044)', () => {
  it('exports exact decimals with formula-safe text cells', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'E1', tracking, net: '950.00' },
        { key: '=HYPERLINK("x")', tracking: '+FX01', net: '-12.34' },
      ]),
    );
    const res = await finance.get(`${base(ws)}/cod/statements/${statementId}/export`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const text = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain(',950.00,');
    expect(text).toContain(',-12.34,');
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toContain(",'+FX01,");
  });

  it('OPERATIONS_MANAGER sees only shipment-level settlement; VIEWER sees none', async () => {
    const { ws, owner, finance, members, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'O1', tracking, net: '950.00' }]),
    );
    const ops = members.OPERATIONS_MANAGER;
    expect((await ops.get(`${base(ws)}/cod/statements`)).status).toBe(403);
    expect((await ops.get(`${base(ws)}/cod/statements/${statementId}`)).status).toBe(403);
    expect((await ops.get(`${base(ws)}/shipments/${shipment.id}/settlement`)).status).toBe(200);
    expect(
      (await members.VIEWER.get(`${base(ws)}/shipments/${shipment.id}/settlement`)).status,
    ).toBe(403);
    expect((await members.SUPPORT_AGENT.get(`${base(ws)}/cod/statements`)).status).toBe(403);
  });

  it('another workspace cannot see or touch a statement, line or settlement', async () => {
    const { t, ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'X1', tracking, net: '950.00' }]),
    );
    const [line] = await linesOf(finance, ws, statementId);
    const intruder = await signedInUser(t, 'intruder');
    const otherWs = await intruder.createWorkspace('Other Fictional Store');
    expect((await intruder.get(`${base(otherWs)}/cod/statements/${statementId}`)).status).toBe(404);
    expect(
      (await intruder.get(`${base(otherWs)}/shipments/${shipment.id}/settlement`)).status,
    ).toBe(404);
    const steal = await decide(intruder, otherWs, line!, 'REJECT');
    expect(steal.status).toBe(404);
    const list = await intruder.get(`${base(otherWs)}/cod/statements`);
    expect(list.body.data).toEqual([]);
    // Using the victim's workspace id with the intruder's session is refused outright.
    expect((await intruder.get(`${base(ws)}/cod/statements/${statementId}`)).status).toBe(404);
  });
});

describe('COD exceptions (DR-052 g, docs/02 §6.3)', () => {
  it('opens COD_DISCREPANCY when a finalized shipment is short paid, and clears it once complete', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const { shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const runner = makeWorker();
    const first = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'K1', tracking, net: '900.00' }]),
    );
    const [line] = await linesOf(finance, ws, first);
    expect((await decide(finance, ws, line!, 'MARK_FINAL_SETTLEMENT')).status).toBe(200);
    await finalize(finance, owner, ws, first);
    await runner.settle(ws);
    const opened = await exceptionsOfType(ws, 'COD_DISCREPANCY');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      shipmentId: shipment.id,
      incidentKey: `shipment:${shipment.id}:cod`,
    });
    expect((await settlementOf(finance, ws, shipment.id)).settlement.status).toBe('SHORT_PAID');

    // The carrier pays the rest: a corrected statement brings the shipment to COMPLETE.
    const second = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'K2', tracking, net: '50.00' }]),
    );
    const [rest] = await linesOf(finance, ws, second);
    expect(rest?.matchingStatus).toBe('MATCHED');
    await finalize(finance, owner, ws, second);
    await runner.settle(ws);
    const after = await exceptionsOfType(ws, 'COD_DISCREPANCY');
    expect(after).toHaveLength(1);
    expect(after[0]?.status).toBe('RESOLVED');
    expect(after[0]?.resolutionCode).toBe('AUTO_CLEARED');
  });

  it('opens COD_NOT_REMITTED after the settlement window and clears it on allocation', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const late = await deliveredCodShipment(owner, ws, carrier, { deliveredDaysAgo: 20 });
    const recent = await deliveredCodShipment(owner, ws, carrier, { deliveredDaysAgo: 3 });
    const runner = makeWorker();
    await runner.settle(ws);
    const opened = await exceptionsOfType(ws, 'COD_NOT_REMITTED');
    expect(opened.map((row) => row.shipmentId)).toEqual([late.shipment.id]);

    await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'N1', tracking: late.tracking, net: '950.00' }]),
    );
    await runner.settle(ws);
    const after = await exceptionsOfType(ws, 'COD_NOT_REMITTED');
    expect(after).toHaveLength(1);
    expect(after[0]?.status).toBe('RESOLVED');
    expect(recent.shipment.id).not.toBe(late.shipment.id);
  });
});

/** T-010 scenario: a COD order paid out in a finalized statement, then returned with a refund decision. */
async function refundAfterPayout() {
  const { ws, owner, finance, members, carrier } = await setup();
  const { order, shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
  const statementId = await importStatement(
    finance,
    ws,
    carrier,
    statementCsv([{ key: 'RT1', tracking, net: '950.00' }]),
  );
  await finalize(finance, owner, ws, statementId);
  const [line] = await linesOf(finance, ws, statementId);
  const ops = members.OPERATIONS_MANAGER;
  const support = members.SUPPORT_AGENT;
  const mug = (order.items as { id: string; sku: string | null }[]).find(
    (item) => item.sku === 'MUG-1',
  )!;
  const step = async (res: { status: number; text: string; body: { data: unknown } }) => {
    expect(res.status, res.text).toBeLessThan(300);
    return res.body.data as {
      id: string;
      version: number;
      items: { id: string; approvedQty: number | null }[];
    };
  };
  let ret = await step(
    await ops.post(
      `${base(ws)}/orders/${order.id}/returns`,
      { items: [{ orderItemId: mug.id, quantity: 1, reasonCode: 'CHANGED_MIND' }] },
      key(),
    ),
  );
  ret = await step(
    await ops.post(
      `${base(ws)}/returns/${ret.id}/transitions`,
      { action: 'APPROVE', expectedVersion: ret.version },
      key(),
    ),
  );
  ret = await step(
    await support.post(
      `${base(ws)}/returns/${ret.id}/receipt`,
      {
        items: ret.items.map((item) => ({
          returnItemId: item.id,
          receivedQty: item.approvedQty,
        })),
        expectedVersion: ret.version,
      },
      key(),
    ),
  );
  ret = await step(
    await support.post(
      `${base(ws)}/returns/${ret.id}/inspection`,
      {
        items: ret.items.map((item) => ({ returnItemId: item.id, condition: 'SELLABLE' })),
        expectedVersion: ret.version,
      },
      key(),
    ),
  );
  await step(
    await finance.post(
      `${base(ws)}/returns/${ret.id}/resolution`,
      {
        type: 'REFUND_DECISION',
        refundDecisionMinor: '42750',
        shippingRefundDecisionMinor: '5000',
        expectedVersion: ret.version,
      },
      key(),
    ),
  );
  return { ws, owner, finance, shipment, statementId, line, ret };
}

describe('return after payout (T-010, DR-052 h)', () => {
  it('a refund decision proposes a linked adjustment; the finalized statement is never edited', async () => {
    const { ws, owner, finance, shipment, statementId, line, ret } = await refundAfterPayout();
    await makeWorker().settle(ws);

    const list = await finance.get(`${base(ws)}/cod/adjustments?shipmentId=${shipment.id}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    const proposal = list.body.data[0];
    expect(proposal).toMatchObject({
      source: 'RETURN_REFUND_DECISION',
      status: 'DRAFT',
      amountMinor: '-47750',
      originalLineId: line!.id,
      originalStatementId: statementId,
      returnId: ret.id,
      createdBy: null,
    });

    const act = (client: typeof owner, action: string, version: number) =>
      client.post(
        `${base(ws)}/cod/adjustments/${proposal.id}/review`,
        { action, expectedVersion: version },
        key(),
      );
    const submitted = await act(finance, 'SUBMIT', proposal.version);
    expect(submitted.status).toBe(200);
    const self = await act(finance, 'APPROVE', submitted.body.data.version);
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('SEPARATION_OF_DUTIES');
    expect(submitted.body.data.submittedBy).not.toBeNull();
    // DB-06 in the database too: with no creator, the submitter cannot be the approver.
    await expect(
      withAppRole((client) =>
        client.query(
          `UPDATE "cod_adjustments" SET "status" = 'APPROVED', "approved_at" = now(),
             "approved_by_user_id" = "submitted_by_user_id" WHERE "id" = $1`,
          [proposal.id],
        ),
      ),
    ).rejects.toThrow(/cod_adjustments_sod_check/);
    const approved = await act(owner, 'APPROVE', submitted.body.data.version);
    expect(approved.status).toBe(200);
    expect((await act(finance, 'FINALIZE', approved.body.data.version)).status).toBe(200);

    expect((await getStatement(finance, ws, statementId)).reviewStatus).toBe(
      'CORRECTED_BY_ADJUSTMENT',
    );
    const [after] = await linesOf(finance, ws, statementId);
    expect(after).toMatchObject({ allocatedMinor: '95000', version: line!.version });
    const settlement = await settlementOf(finance, ws, shipment.id);
    expect(settlement.settlement.allocatedMinor).toBe('47250');
  });
  it('R-033: decisions relayed before the consumer existed are proposed once by the replay', async () => {
    const { ws, finance, shipment, statementId, line, ret } = await refundAfterPayout();
    const db = testDb();
    // As before M5: the event was relayed (published) while no COD consumer subscribed to it.
    await db.outboxEvent.updateMany({
      where: { workspaceId: ws, eventType: 'return.resolution_recorded', publishedAt: null },
      data: { publishedAt: new Date() },
    });
    const w = makeWorker();
    await w.settle(ws);
    const proposals = () => finance.get(`${base(ws)}/cod/adjustments?shipmentId=${shipment.id}`);
    expect((await proposals()).body.data).toHaveLength(0);

    // The replay queues it for the real consumer; the worker proposes exactly what it would have.
    expect(await replayMissedDeliveries(workerTestDb(), COD_CONSUMER, w.now())).toBeGreaterThan(0);
    await w.settle(ws);
    const list = (await proposals()).body.data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      source: 'RETURN_REFUND_DECISION',
      status: 'DRAFT',
      amountMinor: '-47750',
      originalLineId: line!.id,
      originalStatementId: statementId,
      returnId: ret.id,
      createdBy: null,
    });

    // Repeating it queues nothing for this workspace and proposes nothing new.
    await replayMissedDeliveries(workerTestDb(), COD_CONSUMER, w.now());
    expect(
      await db.job.count({ where: { workspaceId: ws, status: 'QUEUED', type: 'outbox.deliver' } }),
    ).toBe(0);
    await w.settle(ws);
    expect((await proposals()).body.data).toHaveLength(1);
    const audits = await db.auditEvent.findMany({
      where: { action: 'outbox.replayed', targetId: COD_CONSUMER },
      orderBy: { occurredAt: 'desc' },
      take: 2,
    });
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({ actorType: 'SYSTEM', workspaceId: null });
    await expect(
      replayMissedDeliveries(workerTestDb(), 'no.such.consumer', w.now()),
    ).rejects.toThrow(/unknown consumer/);
  });
  it('R-033: replaying a superseded revision does not bring back a proposal FINANCE discarded', async () => {
    const { ws, finance, shipment, ret } = await refundAfterPayout();
    const db = testDb();
    // Revision 1's event was relayed before the COD consumer existed (never handled).
    await db.outboxEvent.updateMany({
      where: { workspaceId: ws, eventType: 'return.resolution_recorded', publishedAt: null },
      data: { publishedAt: new Date() },
    });
    // Revision 2 is recorded later and proposed normally.
    const current = await finance.get(`${base(ws)}/returns/${ret.id}`);
    expect(current.status, current.text).toBe(200);
    const revised = await finance.post(
      `${base(ws)}/returns/${ret.id}/resolution`,
      {
        type: 'REFUND_DECISION',
        refundDecisionMinor: '40000',
        shippingRefundDecisionMinor: '5000',
        expectedVersion: current.body.data.version,
      },
      key(),
    );
    expect(revised.status, revised.text).toBe(200);
    const w = makeWorker();
    await w.settle(ws);
    const proposals = async () =>
      (await finance.get(`${base(ws)}/cod/adjustments?shipmentId=${shipment.id}`)).body.data as {
        id: string;
        status: string;
        amountMinor: string;
        version: number;
      }[];
    const [proposal] = await proposals();
    expect(proposal).toMatchObject({ status: 'DRAFT', amountMinor: '-45000' });

    // FINANCE discards it; replaying the old revision's event must not propose it again.
    const discarded = await finance.post(
      `${base(ws)}/cod/adjustments/${proposal!.id}/review`,
      { action: 'DISCARD', expectedVersion: proposal!.version },
      key(),
    );
    expect(discarded.status, discarded.text).toBe(200);
    expect(await replayMissedDeliveries(workerTestDb(), COD_CONSUMER, w.now())).toBeGreaterThan(0);
    await w.settle(ws);
    const after = await proposals();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: proposal!.id, status: 'DISCARDED' });
  });
});

describe('re-running matching on a draft statement (FR-039, NFR-020)', () => {
  it('keeps decided lines and their money, re-evaluates the rest, and stops once submitted', async () => {
    const { ws, owner, finance, carrier } = await setup();
    const exact = await deliveredCodShipment(owner, ws, carrier);
    const short = await deliveredCodShipment(owner, ws, carrier);
    const late = await deliveredCodShipment(owner, ws, carrier, { deliver: false });
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([
        { key: 'R1', tracking: exact.tracking, net: '950.00' },
        { key: 'R2', tracking: short.tracking, net: '900.00' },
        { key: 'R3', tracking: late.tracking, net: '950.00' },
      ]),
    );
    let [l1, l2, l3] = await linesOf(finance, ws, statementId);
    expect([l1?.matchingStatus, l2?.matchingStatus, l3?.matchingStatus]).toEqual([
      'MATCHED',
      'NEEDS_REVIEW',
      'NEEDS_REVIEW',
    ]);
    expect(l3?.reasonCodes).toContain('STATUS_NOT_COLLECTED');

    // A person decides the short line; then the late shipment is delivered.
    const accepted = await decide(finance, ws, l2!, 'ACCEPT_DISCREPANCY');
    expect(accepted.status).toBe(200);
    await applyEvent(ws, late.shipment.id, 'OUT_FOR_DELIVERY', ago(1));
    await applyEvent(ws, late.shipment.id, 'DELIVERED', ago(0.5));

    const before = await getStatement(finance, ws, statementId);
    const stale = await finance.post(
      `${base(ws)}/cod/statements/${statementId}/runs`,
      { expectedVersion: before.version - 1 },
      key(),
    );
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    const rerun = await finance.post(
      `${base(ws)}/cod/statements/${statementId}/runs`,
      { expectedVersion: before.version },
      key(),
    );
    expect(rerun.status).toBe(200);
    expect(rerun.body.data.version).toBe(before.version + 1);
    [l1, l2, l3] = await linesOf(finance, ws, statementId);
    // The decided line keeps its decision and allocation; nothing is allocated twice.
    expect(l2?.allocatedMinor).toBe('90000');
    expect(l2?.version).toBe(accepted.body.data.version);
    expect(l1).toMatchObject({ matchingStatus: 'MATCHED', allocatedMinor: '95000' });
    // The undecided line is evaluated afresh and now matches.
    expect(l3).toMatchObject({ matchingStatus: 'MATCHED', allocatedMinor: '95000' });
    expect((await settlementOf(finance, ws, exact.shipment.id)).provisional.allocatedMinor).toBe(
      '95000',
    );

    // Once submitted for review, matching cannot run again and nothing changes.
    const submitted = await review(finance, ws, statementId, 'SUBMIT', rerun.body.data.version);
    expect(submitted.status).toBe(200);
    const refused = await finance.post(
      `${base(ws)}/cod/statements/${statementId}/runs`,
      { expectedVersion: submitted.body.data.version },
      key(),
    );
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('ILLEGAL_TRANSITION');
    expect(await linesOf(finance, ws, statementId)).toEqual([l1, l2, l3]);
  });

  it('a dated statement picks fee terms by its own date on a re-run; an unknown statement is 404', async () => {
    const { ws, owner, finance } = await setup({ agreement: false });
    // A second fictional carrier whose only fee agreement starts on 1 June 2026.
    const carrier = await createCarrier(owner, ws);
    const agreement = await addFeeAgreement(finance, ws, carrier, { effectiveFrom: '2026-06-01' });
    expect(agreement.status, agreement.text).toBe(201);
    // Not delivered yet, so the statement date (not a delivery date) picks the agreement.
    const pending = await deliveredCodShipment(owner, ws, carrier, { deliver: false });
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'D1', tracking: pending.tracking, net: '950.00' }]),
      { statementDate: '2026-01-15' },
    );
    const before = await getStatement(finance, ws, statementId);
    const rerun = await finance.post(
      `${base(ws)}/cod/statements/${statementId}/runs`,
      { expectedVersion: before.version },
      key(),
    );
    expect(rerun.status, rerun.text).toBe(200);
    const [line] = await linesOf(finance, ws, statementId);
    // 15 January 2026 is before the agreement starts: no fee terms apply, so it needs review.
    expect(line?.matchingStatus).toBe('NEEDS_REVIEW');
    expect(line?.reasonCodes).toContain('FEE_UNKNOWN');

    const unknown = await finance.post(
      `${base(ws)}/cod/statements/00000000-0000-7000-8000-000000000000/runs`,
      { expectedVersion: 1 },
      key(),
    );
    expect(unknown.status).toBe(404);
  });

  it("the statement lock never reaches another workspace's statement (SEC-008)", async () => {
    const a = await setup();
    const b = await setup();
    const own = await deliveredCodShipment(a.owner, a.ws, a.carrier);
    const statementId = await importStatement(
      a.finance,
      a.ws,
      a.carrier,
      statementCsv([{ key: 'X1', tracking: own.tracking, net: '950.00' }]),
    );
    const lock = (workspaceId: string) =>
      testDb().$transaction((tx) => lockStatementInTx(tx, workspaceId, statementId));
    await expect(lock(b.ws)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(lock(a.ws)).resolves.toMatchObject({ id: statementId, workspaceId: a.ws });
  });

  it('a statement whose lines have no tracking number re-runs without matching anything', async () => {
    const { ws, finance, carrier } = await setup();
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'N1', tracking: '', net: '950.00' }]),
    );
    const before = await getStatement(finance, ws, statementId);
    const rerun = await finance.post(
      `${base(ws)}/cod/statements/${statementId}/runs`,
      { expectedVersion: before.version },
      key(),
    );
    expect(rerun.status).toBe(200);
    const [line] = await linesOf(finance, ws, statementId);
    expect(line).toMatchObject({
      matchingStatus: 'NEEDS_REVIEW',
      reasonCodes: ['MISSING_IDENTIFIER'],
      allocatedMinor: '0',
    });
  });
});
