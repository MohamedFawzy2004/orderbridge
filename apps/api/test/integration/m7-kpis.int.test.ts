import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { KpiId, KpiOverview, KpiPeriod, Role } from '@orderbridge/contracts';
import { KpiService } from '../../src/modules/reporting/index.js';
import { makeApp, signedInUser, testDb, workspaceWithRoles, type Client } from './harness.js';
import { addShipment, base, createCarrier, orderIn } from './m3-harness.js';

/**
 * M7 slice 2 (FR-051, PRD §9, D-1, T-071): every KPI on a fixture whose answer is worked out by
 * hand in the comments, including each exclusion and the window edges (Saturday 00:00 local,
 * Friday 23:59:59 local, month ends, the April 2026 DST week). Rows are inserted with fixed
 * timestamps; the service runs with a fixed clock. HTTP tests cover role scoping and tenancy.
 */
const t = makeApp();
const db = testDb();
const TZ_OFFSET_NOTE = 'Africa/Cairo: EET +02:00, EEST +03:00 from Fri 24 Apr to Thu 29 Oct 2026';
void TZ_OFFSET_NOTE;

async function kpis(
  workspaceId: string,
  now: string,
  period: KpiPeriod,
  role: Role = 'OWNER',
): Promise<KpiOverview> {
  const service = new KpiService({ db, now: () => new Date(now) });
  return service.overview({ id: randomUUID(), workspaceId, role }, period);
}
const kpi = (overview: KpiOverview, id: KpiId) => {
  const found = overview.kpis.find((k) => k.id === id);
  if (!found) throw new Error(`${id} missing`);
  return found;
};

async function ownerWorkspace(): Promise<{ ws: string; owner: Client }> {
  const owner = await signedInUser(t, 'kpi-owner');
  return { ws: await owner.createWorkspace('Fictional KPI Store'), owner };
}

let exceptionNo = 0;
async function exception(
  workspaceId: string,
  f: {
    createdAt: string;
    status?: 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'WAITING_EXTERNAL' | 'RESOLVED' | 'CLOSED';
    slaDueAt?: string;
    resolvedAt?: string;
    resolutionCode?: string;
    firstActionAt?: string;
    assigneeUserId?: string;
    snoozedUntil?: string;
  },
) {
  exceptionNo += 1;
  const status = f.status ?? (f.resolvedAt ? 'RESOLVED' : 'OPEN');
  await db.exception.create({
    data: {
      workspaceId,
      exceptionNumber: exceptionNo,
      type: 'MANUAL',
      category: 'DATA',
      severity: 'S3',
      status,
      incidentKey: `kpi-${randomUUID()}`,
      title: 'Fictional KPI case',
      assigneeUserId: f.assigneeUserId ?? null,
      slaDueAt: new Date(f.slaDueAt ?? '2030-01-01T00:00:00Z'),
      resolvedAt: f.resolvedAt ? new Date(f.resolvedAt) : null,
      resolutionCode: f.resolvedAt ? (f.resolutionCode ?? 'OTHER') : null,
      firstActionAt: f.firstActionAt ? new Date(f.firstActionAt) : null,
      snoozedUntil: f.snoozedUntil ? new Date(f.snoozedUntil) : null,
      snoozeReason: f.snoozedUntil ? 'Fictional snooze' : null,
      followUpAt: status === 'WAITING_EXTERNAL' ? new Date('2030-01-01T00:00:00Z') : null,
      closedAt: status === 'CLOSED' && f.resolvedAt ? new Date(f.resolvedAt) : null,
      createdAt: new Date(f.createdAt),
    },
  });
}

// ---- COD fixtures ----------------------------------------------------------------------------
const sha = () => createHash('sha256').update(randomUUID()).digest('hex');
let statementNo = 0;
async function statement(
  ctx: { ws: string; carrier: string; importer: string; approver: string },
  f: {
    status: 'DRAFT' | 'APPROVED' | 'FINALIZED' | 'CORRECTED_BY_ADJUSTMENT';
    createdAt: string;
    finalizedAt?: string;
  },
) {
  const batch = await db.importBatch.create({
    data: {
      workspaceId: ctx.ws,
      kind: 'COD_STATEMENT',
      status: 'COMMITTED',
      fileName: 'fictional-statement.csv',
      fileSha256: sha(),
      fileSize: 1,
      fileBytes: Buffer.from('x'),
      detectedEncoding: 'utf-8',
      commitMode: 'ALL_OR_NOTHING',
      createdByUserId: ctx.importer,
      committedByUserId: ctx.importer,
      committedAt: new Date(f.createdAt),
    },
  });
  statementNo += 1;
  const approved = f.status !== 'DRAFT';
  const final = f.status === 'FINALIZED' || f.status === 'CORRECTED_BY_ADJUSTMENT';
  const row = await db.codStatement.create({
    data: {
      workspaceId: ctx.ws,
      statementNumber: statementNo,
      carrierAccountId: ctx.carrier,
      importBatchId: batch.id,
      linesTotalMinor: 0n,
      fileSha256: sha(),
      reviewStatus: f.status,
      lineCount: 0,
      importedByUserId: ctx.importer,
      approvedByUserId: approved ? ctx.approver : null,
      approvedAt: approved ? new Date(f.createdAt) : null,
      finalizedByUserId: final ? ctx.approver : null,
      finalizedAt: final ? new Date(f.finalizedAt ?? f.createdAt) : null,
      snapshotSha256: final ? sha() : null,
      createdAt: new Date(f.createdAt),
    },
  });
  return row.id;
}

let lineNo = 0;
async function line(
  ctx: { ws: string; carrier: string; approver: string },
  statementId: string,
  f: {
    createdAt: string;
    matching: 'UNMATCHED' | 'NEEDS_REVIEW' | 'MATCHED' | 'REJECTED';
    net?: bigint;
    expected?: bigint | null;
    currency?: string;
    decision?: 'ACCEPT_DISCREPANCY' | 'REJECT';
    disputed?: boolean;
    duplicateOf?: string;
    shipmentId?: string;
  },
) {
  lineNo += 1;
  const row = await db.codStatementLine.create({
    data: {
      workspaceId: ctx.ws,
      statementId,
      carrierAccountId: ctx.carrier,
      lineNo,
      rowHash: sha(),
      netRemittedMinor: f.net ?? 0n,
      currency: f.currency ?? 'EGP',
      rawJson: {},
      matchingStatus: f.matching,
      expectedRemittanceMinor: f.expected === undefined ? 0n : f.expected,
      decision: f.decision ?? null,
      decisionReason: f.decision ? 'Fictional reason' : null,
      decidedByUserId: f.decision ? ctx.approver : null,
      decidedAt: f.decision ? new Date(f.createdAt) : null,
      disputedAt: f.disputed ? new Date(f.createdAt) : null,
      duplicateOfLineId: f.duplicateOf ?? null,
      shipmentId: f.shipmentId ?? null,
      createdAt: new Date(f.createdAt),
    },
  });
  return row.id;
}

async function codSetup() {
  const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
  const carrier = await createCarrier(owner, ws, 'Fictional COD Courier', []);
  return {
    ctx: { ws, carrier, importer: owner.userId, approver: members.FINANCE.userId },
    owner,
    members,
  };
}

describe('KPI-01 exception SLA attainment (week Sat–Fri, DST week)', () => {
  it('counts exceptions resolved in the week, on time ≤ due, false positives excluded', async () => {
    const { ws } = await ownerWorkspace();
    // Previous week of Mon 27 Apr 2026: Sat 18 Apr 00:00 EET (17 Apr 22:00Z) to
    // Sat 25 Apr 00:00 EEST (24 Apr 21:00Z): 7 days minus the DST hour.
    const c = '2026-04-10T08:00:00Z';
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-20T10:00:00Z',
      slaDueAt: '2026-04-21T10:00:00Z',
    }); // on time
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-20T10:00:00Z',
      slaDueAt: '2026-04-19T10:00:00Z',
    }); // late
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-21T10:00:00Z',
      slaDueAt: '2026-04-30T10:00:00Z',
      resolutionCode: 'FALSE_POSITIVE',
    }); // excluded
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-17T21:59:59Z',
      slaDueAt: '2026-04-30T10:00:00Z',
    }); // Fri 23:59:59 EET: week before
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-17T22:00:00Z',
      slaDueAt: '2026-04-18T10:00:00Z',
    }); // Sat 00:00: in, on time
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-24T20:59:59Z',
      slaDueAt: '2026-04-24T10:00:00Z',
    }); // Fri 23:59:59 EEST: in, late
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-24T21:00:00Z',
      slaDueAt: '2026-04-30T10:00:00Z',
    }); // Sat 00:00 EEST: next week
    await exception(ws, {
      createdAt: c,
      resolvedAt: '2026-04-22T10:00:00Z',
      slaDueAt: '2026-04-22T10:00:00Z',
    }); // exactly due: on time
    await exception(ws, {
      createdAt: c,
      status: 'CLOSED',
      resolvedAt: '2026-04-23T10:00:00Z',
      slaDueAt: '2026-04-29T10:00:00Z',
    }); // closed later: still counted, on time
    await exception(ws, { createdAt: c }); // open: not counted

    const result = kpi(await kpis(ws, '2026-04-27T09:00:00Z', 'previous'), 'KPI-01');
    expect(result.window).toEqual({
      kind: 'WEEK',
      start: '2026-04-17T22:00:00.000Z',
      end: '2026-04-24T21:00:00.000Z',
    });
    // On time: 20 Apr (due 21), Sat 00:00, exactly due, closed one = 4. Counted: those + 2 late = 6.
    expect(result).toMatchObject({
      status: 'OK',
      value: { kind: 'RATIO', numerator: 4, denominator: 6 },
    });
  }, 60_000);

  it('a week with no resolved exception is insufficient data, not 0 % or 100 %', async () => {
    const { ws } = await ownerWorkspace();
    await exception(ws, { createdAt: '2026-04-20T08:00:00Z' });
    const result = kpi(await kpis(ws, '2026-04-27T09:00:00Z', 'previous'), 'KPI-01');
    expect(result).toMatchObject({ status: 'INSUFFICIENT_DATA', reason: 'NO_DATA', value: null });
  }, 60_000);
});

describe('KPI-02 median time to first action', () => {
  it('is the median of first_action_at − created_at over first actions in the week', async () => {
    const { ws } = await ownerWorkspace();
    const created = '2026-04-20T08:00:00Z';
    const plus = (s: number) => new Date(Date.parse(created) + s * 1000).toISOString();
    for (const s of [600, 1800, 3600, 7200]) {
      await exception(ws, { createdAt: created, firstActionAt: plus(s) });
    }
    // First action Sat 25 Apr 00:00 EEST: the next week. No first action: not in the sample.
    await exception(ws, {
      createdAt: '2026-04-24T20:59:00Z',
      firstActionAt: '2026-04-24T21:00:00Z',
    });
    await exception(ws, { createdAt: created });
    // Median of 600, 1800, 3600, 7200 = (1800 + 3600) / 2 = 2700 s.
    const result = kpi(await kpis(ws, '2026-04-27T09:00:00Z', 'previous'), 'KPI-02');
    expect(result).toMatchObject({
      status: 'OK',
      value: { kind: 'MEDIAN_DURATION', medianSeconds: 2700, sampleSize: 4 },
    });
  }, 60_000);
});

describe('KPI-03 unowned exception backlog (live snapshot, 4 business hours)', () => {
  it('counts OPEN exceptions older than 4 business hours (not wall-clock hours) over all open ones', async () => {
    const { ws, owner } = await ownerWorkspace();
    // Now: Saturday 7 Nov 2026 11:00 EET (09:00Z). 4 business hours back: 1 h on Saturday
    // (10:00–11:00), Friday closed, 3 h back from Thursday's 18:00 close → cutoff Thursday
    // 5 Nov 15:00 EET (13:00Z).
    await exception(ws, { createdAt: '2026-11-05T12:59:59Z' }); // older: unowned
    await exception(ws, { createdAt: '2026-11-05T13:00:01Z' }); // 44 h wall clock, < 4 business h
    await exception(ws, { createdAt: '2026-11-06T10:00:00Z' }); // Friday: 1 business h so far
    await exception(ws, {
      createdAt: '2026-11-01T10:00:00Z',
      status: 'ASSIGNED',
      assigneeUserId: owner.userId,
    });
    await exception(ws, {
      createdAt: '2026-11-01T10:00:00Z',
      snoozedUntil: '2026-11-08T08:00:00Z',
    }); // snoozed: excluded
    await exception(ws, {
      createdAt: '2026-11-01T10:00:00Z',
      snoozedUntil: '2026-11-07T08:00:00Z',
    }); // snooze over: unowned
    await exception(ws, { createdAt: '2026-11-01T10:00:00Z', resolvedAt: '2026-11-02T10:00:00Z' }); // resolved: excluded
    await exception(ws, {
      createdAt: '2026-11-01T10:00:00Z',
      status: 'WAITING_EXTERNAL',
      assigneeUserId: owner.userId,
    });
    await exception(ws, { createdAt: '2026-11-07T10:00:00Z' }); // after the snapshot: excluded

    const result = kpi(await kpis(ws, '2026-11-07T09:00:00Z', 'current'), 'KPI-03');
    expect(result.window).toEqual({
      kind: 'LIVE',
      start: '2026-11-07T09:00:00.000Z',
      end: '2026-11-07T09:00:00.000Z',
    });
    // Unowned: 12:59:59Z Thursday and the expired snooze = 2. Open: those + 2 young OPEN +
    // ASSIGNED + WAITING_EXTERNAL = 6.
    expect(result).toMatchObject({
      status: 'OK',
      value: { kind: 'RATIO', numerator: 2, denominator: 6 },
    });
  }, 60_000);
});

describe('KPI-04 COD explanation rate and KPI-06 reconciliation cycle time (month)', () => {
  it('counts lines of statements finalized in the month; MATCHED or decided = explained', async () => {
    const { ctx } = await codSetup();
    // Previous month of 16 Nov 2026 = October: 1 Oct 00:00 EEST (30 Sep 21:00Z) to
    // 1 Nov 00:00 EET (31 Oct 22:00Z).
    const s1 = await statement(ctx, {
      status: 'FINALIZED',
      createdAt: '2026-10-10T10:00:00Z',
      finalizedAt: '2026-10-15T10:00:00Z',
    });
    await line(ctx, s1, { createdAt: '2026-10-10T10:00:00Z', matching: 'MATCHED' });
    await line(ctx, s1, {
      createdAt: '2026-10-10T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      decision: 'ACCEPT_DISCREPANCY',
    });
    await line(ctx, s1, {
      createdAt: '2026-10-10T10:00:00Z',
      matching: 'REJECTED',
      decision: 'REJECT',
    });
    await line(ctx, s1, { createdAt: '2026-10-10T10:00:00Z', matching: 'UNMATCHED' }); // unexplained
    // Corrected after finalization: still finalized in October (last second, 23:59:59 EET).
    const s2 = await statement(ctx, {
      status: 'CORRECTED_BY_ADJUSTMENT',
      createdAt: '2026-10-20T10:00:00Z',
      finalizedAt: '2026-10-31T21:59:59Z',
    });
    await line(ctx, s2, { createdAt: '2026-10-20T10:00:00Z', matching: 'MATCHED' });
    // Finalized at 1 Nov 00:00 EET: November. Approved but not finalized: not counted.
    const s3 = await statement(ctx, {
      status: 'FINALIZED',
      createdAt: '2026-10-25T10:00:00Z',
      finalizedAt: '2026-10-31T22:00:00Z',
    });
    await line(ctx, s3, { createdAt: '2026-10-25T10:00:00Z', matching: 'UNMATCHED' });
    const s4 = await statement(ctx, { status: 'APPROVED', createdAt: '2026-10-12T10:00:00Z' });
    await line(ctx, s4, { createdAt: '2026-10-12T10:00:00Z', matching: 'UNMATCHED' });

    const overview = await kpis(ctx.ws, '2026-11-16T12:00:00Z', 'previous');
    expect(kpi(overview, 'KPI-04')).toMatchObject({
      status: 'OK',
      window: { kind: 'MONTH', start: '2026-09-30T21:00:00.000Z', end: '2026-10-31T22:00:00.000Z' },
      value: { kind: 'RATIO', numerator: 4, denominator: 5 },
    });
    // KPI-06: s1 = 5 days = 432000 s; s2 = 11 d 11:59:59 = 993599 s. Median = 712799.5 → 712800.
    expect(kpi(overview, 'KPI-06')).toMatchObject({
      status: 'OK',
      value: { kind: 'MEDIAN_DURATION', medianSeconds: 712_800, sampleSize: 2 },
    });
  }, 60_000);

  it('a non-EGP line makes KPI-04 insufficient data instead of mixing currencies', async () => {
    const { ctx } = await codSetup();
    const s = await statement(ctx, {
      status: 'FINALIZED',
      createdAt: '2026-10-10T10:00:00Z',
      finalizedAt: '2026-10-15T10:00:00Z',
    });
    await line(ctx, s, { createdAt: '2026-10-10T10:00:00Z', matching: 'MATCHED' });
    await line(ctx, s, { createdAt: '2026-10-10T10:00:00Z', matching: 'MATCHED', currency: 'USD' });
    const result = kpi(await kpis(ctx.ws, '2026-11-16T12:00:00Z', 'previous'), 'KPI-04');
    expect(result).toMatchObject({
      status: 'INSUFFICIENT_DATA',
      reason: 'NON_EGP_LINES',
      value: null,
    });
  }, 60_000);
});

describe('KPI-05 unexplained COD variance (EGP, month)', () => {
  it('sums |actual − expected| of NEEDS_REVIEW lines older than 14 days, disputes excluded', async () => {
    const { ctx } = await codSetup();
    // Current month of Fri 20 Nov 2026 10:00Z = November (31 Oct 22:00Z to 30 Nov 22:00Z).
    // "Older than 14 days" = created before 6 Nov 10:00Z.
    const s = await statement(ctx, { status: 'DRAFT', createdAt: '2026-11-01T10:00:00Z' });
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 10_000n,
      expected: 12_500n,
    }); // 2500
    await line(ctx, s, {
      createdAt: '2026-11-03T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 9_000n,
      expected: 8_000n,
    }); // 1000
    await line(ctx, s, {
      createdAt: '2026-11-06T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 0n,
      expected: 5_000n,
    }); // exactly 14 d: not older
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 0n,
      expected: 7_000n,
      disputed: true,
    }); // dispute
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'MATCHED',
      net: 5_000n,
      expected: 5_000n,
    }); // explained
    await line(ctx, s, {
      createdAt: '2026-10-31T21:59:59Z',
      matching: 'NEEDS_REVIEW',
      net: 0n,
      expected: 99_999n,
    }); // October

    const overview = await kpis(ctx.ws, '2026-11-20T10:00:00Z', 'current');
    // 2500 + 1000 = 3500 over 2 lines; month Σ expected = 12500 + 8000 + 5000 + 7000 + 5000.
    expect(kpi(overview, 'KPI-05')).toMatchObject({
      status: 'OK',
      value: {
        kind: 'AMOUNT',
        currency: 'EGP',
        amountMinor: '3500',
        lineCount: 2,
        monthExpectedMinor: '37500',
      },
    });
    // FINANCE sees it; a VIEWER sees that it exists but not the amount.
    expect(
      kpi(await kpis(ctx.ws, '2026-11-20T10:00:00Z', 'current', 'FINANCE'), 'KPI-05').status,
    ).toBe('OK');
    expect(
      kpi(await kpis(ctx.ws, '2026-11-20T10:00:00Z', 'current', 'VIEWER'), 'KPI-05'),
    ).toMatchObject({
      status: 'RESTRICTED',
      value: null,
    });
  }, 60_000);

  it('a duplicate or REJECTED line adds neither variance nor expected amount (M7 COD review)', async () => {
    const { ctx } = await codSetup();
    const s = await statement(ctx, { status: 'DRAFT', createdAt: '2026-11-01T10:00:00Z' });
    const s2 = await statement(ctx, { status: 'DRAFT', createdAt: '2026-11-02T10:00:00Z' });
    const original = await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 8_000n,
      expected: 10_000n,
    }); // 2000
    // The carrier re-sends the same row in another statement: no statement impact.
    await line(ctx, s2, {
      createdAt: '2026-11-03T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 8_000n,
      expected: 10_000n,
      duplicateOf: original,
    });
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'REJECTED',
      net: 0n,
      expected: 4_000n,
      decision: 'REJECT',
    });
    expect(kpi(await kpis(ctx.ws, '2026-11-20T10:00:00Z', 'current'), 'KPI-05')).toMatchObject({
      status: 'OK',
      value: { amountMinor: '2000', lineCount: 1, monthExpectedMinor: '10000' },
    });
  }, 60_000);

  it('K-1: measures the variance once per shipment, so a split remittance is not counted twice', async () => {
    const { ctx, owner } = await codSetup();
    const shipmentOf = async () => {
      const order = await orderIn(owner, ctx.ws);
      return (await addShipment(owner, ctx.ws, order.id, ctx.carrier)).id;
    };
    const split = await shipmentOf();
    const short = await shipmentOf();
    const s = await statement(ctx, { status: 'DRAFT', createdAt: '2026-11-01T10:00:00Z' });
    // Expected 10,000 paid as 6,000 + 4,000: fully paid, nothing unexplained.
    for (const net of [6_000n, 4_000n]) {
      await line(ctx, s, {
        createdAt: '2026-11-02T10:00:00Z',
        matching: 'NEEDS_REVIEW',
        net,
        expected: 10_000n,
        shipmentId: split,
      });
    }
    // Expected 5,000: 3,000 waiting in review plus 1,000 already matched -> 1,000 short.
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 3_000n,
      expected: 5_000n,
      shipmentId: short,
    });
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'MATCHED',
      net: 1_000n,
      expected: 5_000n,
      shipmentId: short,
    });
    // A line with no shipment is measured on its own.
    await line(ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 0n,
      expected: 700n,
    });
    expect(kpi(await kpis(ctx.ws, '2026-11-20T10:00:00Z', 'current'), 'KPI-05')).toMatchObject({
      status: 'OK',
      value: { amountMinor: '1700', lineCount: 4, monthExpectedMinor: '15700' },
    });
  }, 90_000);

  it('a counted line without an expected amount, or a non-EGP line, is insufficient data', async () => {
    const missing = await codSetup();
    const s = await statement(missing.ctx, { status: 'DRAFT', createdAt: '2026-11-01T10:00:00Z' });
    await line(missing.ctx, s, {
      createdAt: '2026-11-02T10:00:00Z',
      matching: 'NEEDS_REVIEW',
      net: 100n,
      expected: null,
    });
    expect(
      kpi(await kpis(missing.ctx.ws, '2026-11-20T10:00:00Z', 'current'), 'KPI-05'),
    ).toMatchObject({
      status: 'INSUFFICIENT_DATA',
      reason: 'MISSING_EXPECTED_AMOUNT',
    });

    const foreign = await codSetup();
    const s2 = await statement(foreign.ctx, { status: 'DRAFT', createdAt: '2026-11-01T10:00:00Z' });
    await line(foreign.ctx, s2, {
      createdAt: '2026-11-19T10:00:00Z',
      matching: 'MATCHED',
      net: 100n,
      expected: 100n,
      currency: 'USD',
    });
    expect(
      kpi(await kpis(foreign.ctx.ws, '2026-11-20T10:00:00Z', 'current'), 'KPI-05'),
    ).toMatchObject({
      status: 'INSUFFICIENT_DATA',
      reason: 'NON_EGP_LINES',
    });
  }, 90_000);
});

describe('KPI-07 return case cycle time (month)', () => {
  it('is the median of closed_at − created_at for returns closed in the month', async () => {
    const { ws, owner } = await ownerWorkspace();
    const order = await orderIn(owner, ws);
    let n = 1000;
    const closedReturn = async (createdAt: string, closedAt: string) => {
      n += 1;
      await db.return.create({
        data: {
          workspaceId: ws,
          returnNumber: n,
          orderId: order.id,
          status: 'CLOSED',
          deliveryBasis: 'MANAGER_OVERRIDE',
          overrideReason: 'Fictional fixture',
          windowDaysApplied: 14,
          outsideWindow: false,
          receiptMethod: 'DROP_OFF',
          approvedAt: new Date(createdAt),
          receivedAt: new Date(createdAt),
          resolvedAt: new Date(closedAt),
          closedAt: new Date(closedAt),
          createdByUserId: owner.userId,
          createdAt: new Date(createdAt),
        },
      });
    };
    await closedReturn('2026-10-01T10:00:00Z', '2026-10-03T10:00:00Z'); // 172800
    await closedReturn('2026-10-05T10:00:00Z', '2026-10-06T10:00:00Z'); // 86400
    await closedReturn('2026-10-10T10:00:00Z', '2026-10-31T21:59:59Z'); // 1857599 (last second)
    await closedReturn('2026-10-10T10:00:00Z', '2026-10-31T22:00:00Z'); // November: excluded
    n += 1;
    await db.return.create({
      data: {
        workspaceId: ws,
        returnNumber: n,
        orderId: order.id,
        status: 'CANCELLED',
        deliveryBasis: 'MANAGER_OVERRIDE',
        overrideReason: 'Fictional fixture',
        windowDaysApplied: 14,
        outsideWindow: false,
        createdByUserId: owner.userId,
        createdAt: new Date('2026-10-02T10:00:00Z'),
      },
    }); // cancelled returns never carry closed_at (returns_status_facts_chk)

    const result = kpi(await kpis(ws, '2026-11-16T12:00:00Z', 'previous'), 'KPI-07');
    expect(result).toMatchObject({
      status: 'OK',
      value: { kind: 'MEDIAN_DURATION', medianSeconds: 172_800, sampleSize: 3 },
    });
  }, 60_000);
});

describe('KPI-08 weekly active operators', () => {
  it('counts members (not VIEWER) with a mutating action in the week over active members', async () => {
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    const event = (user: Client | null, action: string, occurredAt: string) =>
      db.auditEvent.create({
        data: {
          workspaceId: ws,
          actorType: user ? 'USER' : 'SYSTEM',
          actorUserId: user?.userId ?? null,
          action,
          category: 'fixture',
          occurredAt: new Date(occurredAt),
        },
      });
    await event(members.OPERATIONS_MANAGER, 'exception.assigned', '2026-04-20T10:00:00Z'); // active
    await event(members.SUPPORT_AGENT, 'return.created', '2026-04-24T20:59:59Z'); // Fri 23:59:59 EEST
    await event(members.SUPPORT_AGENT, 'order.note_added', '2026-04-21T10:00:00Z'); // same user
    await event(members.OWNER, 'order.created', '2026-04-17T21:59:59Z'); // week before
    await event(members.OWNER, 'customer.pii.revealed', '2026-04-21T10:00:00Z'); // a read
    await event(members.FINANCE, 'auth.login_succeeded', '2026-04-21T10:00:00Z'); // sign-in
    await event(members.VIEWER, 'order.note_added', '2026-04-21T10:00:00Z'); // VIEWER excluded
    await event(null, 'exception.auto_resolved', '2026-04-21T10:00:00Z'); // system
    // Active: OPS and SUPPORT = 2. Members without VIEWER: OWNER, OPS, SUPPORT, FINANCE = 4.
    const result = kpi(await kpis(ws, '2026-04-27T09:00:00Z', 'previous'), 'KPI-08');
    expect(result).toMatchObject({
      status: 'OK',
      value: { kind: 'RATIO', numerator: 2, denominator: 4 },
    });
  }, 90_000);
});

describe('GET /overview/kpis: roles and tenancy (D-1, BOLA)', () => {
  it('scopes the KPI set per role; SUPPORT_AGENT is refused; amounts hidden from VIEWER', async () => {
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    const ids = async (role: Role) => {
      const res = await members[role].get(`${base(ws)}/overview/kpis`);
      return { status: res.status, body: res.body };
    };
    const owner = await ids('OWNER');
    expect(owner.status).toBe(200);
    expect(owner.body.data.kpis.map((k: { id: string }) => k.id)).toEqual([
      'KPI-01',
      'KPI-02',
      'KPI-03',
      'KPI-04',
      'KPI-05',
      'KPI-06',
      'KPI-07',
      'KPI-08',
    ]);
    expect(owner.body.data).toMatchObject({
      timezone: 'Africa/Cairo',
      weekStartsOn: 'SAT',
      period: 'current',
      demoData: false,
    });
    expect((await ids('OPERATIONS_MANAGER')).body.data.kpis).toHaveLength(8);
    const finance = await ids('FINANCE');
    expect(finance.body.data.kpis.map((k: { id: string }) => k.id)).toEqual([
      'KPI-04',
      'KPI-05',
      'KPI-06',
    ]);
    const viewer = await ids('VIEWER');
    expect(viewer.body.data.kpis).toHaveLength(8);
    expect(viewer.body.data.kpis.find((k: { id: string }) => k.id === 'KPI-05')).toMatchObject({
      status: 'RESTRICTED',
      value: null,
    });
    expect((await ids('SUPPORT_AGENT')).status).toBe(403);
  }, 90_000);

  it('another workspace gets the same answer as a random one; a bad period is a 422', async () => {
    const { workspaceId: ws, owner } = await workspaceWithRoles(t);
    const outsider = await signedInUser(t, 'outsider');
    await outsider.createWorkspace('Fictional Other Store');
    const known = await outsider.get(`${base(ws)}/overview/kpis`);
    const random = await outsider.get(`${base(randomUUID())}/overview/kpis`);
    expect(known.status).toBe(random.status);
    expect(known.body.detail).toBe(random.body.detail);
    expect([403, 404]).toContain(known.status);
    const bad = await owner.get(`${base(ws)}/overview/kpis?period=lastyear`);
    expect(bad.status).toBe(422);
  }, 90_000);
});
