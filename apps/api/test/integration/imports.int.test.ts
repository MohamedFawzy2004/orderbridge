import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from '@orderbridge/contracts';
import { TEMPLATE_MAPPING, referenceCsv, smallCsv } from '../fixtures/orders.js';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  workspaceWithRoles,
  type Client,
} from './harness.js';

const base = (ws: string) => `/api/v1/workspaces/${ws}/imports`;

function upload(
  client: Client,
  ws: string,
  body: Buffer | string,
  opts: { key?: string; type?: string; name?: string } = {},
) {
  return client.agent
    .post(`${base(ws)}?fileName=${encodeURIComponent(opts.name ?? 'orders.csv')}`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': opts.key ?? randomUUID(),
      'Content-Type': opts.type ?? 'text/csv',
    })
    .send(typeof body === 'string' ? Buffer.from(body, 'utf8') : body);
}

async function uploadAndPreview(
  client: Client,
  ws: string,
  csv: string | Buffer,
  overrides: object = {},
) {
  const up = await upload(client, ws, csv);
  if (up.status !== 201) throw new Error(`upload ${up.status} ${up.text}`);
  const preview = await client.post(`${base(ws)}/${up.body.data.id}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: up.body.data.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: TEMPLATE_MAPPING,
    expectedVersion: up.body.data.version,
    ...overrides,
  });
  return preview;
}

function commit(
  client: Client,
  ws: string,
  batch: { id: string; version: number; previewRevision: number },
  mode: string,
  key = randomUUID(),
) {
  return client.post(
    `${base(ws)}/${batch.id}/commit`,
    { mode, previewRevision: batch.previewRevision, expectedVersion: batch.version },
    { 'Idempotency-Key': key },
  );
}

describe('reference import: 200 rows → 195 valid, 3 invalid, 2 duplicates (US-012, FR-012)', () => {
  it('preview reports the counts and reasons and creates no orders; valid-rows-only imports exactly 195', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'imp-owner');
    const ws = await owner.createWorkspace();
    const { csv, validIds } = referenceCsv();

    const up = await upload(owner, ws, csv);
    expect(up.status).toBe(201);
    expect(up.body.data).toMatchObject({
      status: 'UPLOADED',
      detectedEncoding: 'utf-8',
      detectedDelimiter: ',',
      fileErrors: [],
      alreadyCommittedBatchId: null,
    });
    expect(up.body.data.suggestedMapping).toEqual(TEMPLATE_MAPPING);

    const preview = await owner.post(`${base(ws)}/${up.body.data.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: 1,
    });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({
      status: 'PARSED',
      previewRevision: 1,
      counts: { rows: 200, valid: 195, invalid: 3, duplicates: 2, imported: 0 },
      ignoredColumns: [],
    });
    const db = testDb();
    expect(await db.order.count({ where: { workspaceId: ws } })).toBe(0);
    expect(await db.customer.count({ where: { workspaceId: ws } })).toBe(0);

    const problemRows = await owner.get(
      `${base(ws)}/${up.body.data.id}/rows?filter=PROBLEMS&limit=100`,
    );
    const reasons = problemRows.body.data.map(
      (r: { externalId: string; outcome: string; errors: { code: string }[] }) => [
        r.externalId,
        r.outcome,
        r.errors.map((e) => e.code).join('+'),
      ],
    );
    expect(reasons).toEqual([
      ['FX-BAD-DATE', 'INVALID', 'INVALID_DATE'],
      ['FX-BAD-CUR', 'INVALID', 'UNSUPPORTED_CURRENCY'],
      ['FX-DUP-1', 'DUPLICATE_IN_FILE', 'DUPLICATE_IN_FILE'],
      ['FX-NO-NAME', 'INVALID', 'REQUIRED'],
      ['FX-DUP-1', 'DUPLICATE_IN_FILE', 'DUPLICATE_IN_FILE'],
    ]);

    const done = await commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY');
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({
      status: 'COMMITTED',
      commitMode: 'VALID_ROWS_ONLY',
      counts: { imported: 195 },
    });
    expect(await db.order.count({ where: { workspaceId: ws } })).toBe(195);
    const imported = await db.order.findMany({
      where: { workspaceId: ws },
      select: {
        externalId: true,
        status: true,
        source: true,
        importBatchId: true,
        codAmountDueMinor: true,
      },
    });
    expect(imported.map((o) => o.externalId).sort()).toEqual([...validIds].sort());
    expect(new Set(imported.map((o) => `${o.status}/${o.source}/${o.importBatchId}`))).toEqual(
      new Set([`CONFIRMED/CSV/${up.body.data.id}`]),
    );
    expect(imported.every((o) => o.codAmountDueMinor === 28000n)).toBe(true);
    expect(
      await db.orderStatusHistory.count({
        where: { workspaceId: ws, importBatchId: up.body.data.id },
      }),
    ).toBe(195);
    expect(
      await db.outboxEvent.count({ where: { workspaceId: ws, eventType: 'order.ingested' } }),
    ).toBe(195);
    const numbers = (
      await db.order.findMany({ where: { workspaceId: ws }, select: { orderNumber: true } })
    )
      .map((o) => o.orderNumber)
      .sort((a, b) => a - b);
    expect(numbers[0]).toBe(1001);
    expect(numbers.at(-1)).toBe(1195);
    expect(
      await db.auditEvent.count({ where: { workspaceId: ws, action: 'import.committed' } }),
    ).toBe(1);

    // Error report: the 5 rows that were not imported, with reasons, formula-safe, BOM + CRLF.
    const report = await owner.get(`${base(ws)}/${up.body.data.id}/error-report`);
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toMatch(/^text\/csv/);
    expect(report.headers['content-disposition']).toMatch(
      /^attachment; filename="?import-[0-9a-f]{8}-not-imported\.csv"?$/,
    );
    expect(report.headers['cache-control']).toBe('no-store');
    const text = report.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toMatch(/^row_number,outcome,problems,external_id,/);
    expect(text).toContain('Only EGP is accepted');
    expect(text).toContain('FX-BAD-DATE');
  });

  it('all-or-nothing refuses the whole file and creates nothing when any row has a problem', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'aon');
    const ws = await owner.createWorkspace();
    const preview = await uploadAndPreview(owner, ws, referenceCsv('AON').csv);
    const res = await commit(owner, ws, preview.body.data, 'ALL_OR_NOTHING');
    expect(res.status).toBe(422);
    expect(res.body.errors[0]).toMatchObject({ code: 'IMPORT_HAS_PROBLEMS' });
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(0);
    const batch = await owner.get(`${base(ws)}/${preview.body.data.id}`);
    expect(batch.body.data.status).toBe('PARSED');
    // A clean file imports fully in this mode.
    const clean = await uploadAndPreview(owner, ws, smallCsv('CLEAN', 5));
    const ok = await commit(owner, ws, clean.body.data, 'ALL_OR_NOTHING');
    expect(ok.body.data.counts.imported).toBe(5);
  });
});

describe('re-import, retries and concurrency (BS-02, T-039)', () => {
  it('re-uploading the same file is flagged; a changed file imports only new order IDs and never overwrites', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'reimp');
    const ws = await owner.createWorkspace();
    const first = await uploadAndPreview(owner, ws, smallCsv('RE', 3));
    await commit(owner, ws, first.body.data, 'VALID_ROWS_ONLY');

    const again = await upload(owner, ws, smallCsv('RE', 3));
    expect(again.body.data.alreadyCommittedBatchId).toBe(first.body.data.id);
    const againPreview = await owner.post(`${base(ws)}/${again.body.data.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: 1,
    });
    expect(againPreview.body.data.counts).toMatchObject({ valid: 0, duplicates: 3 });
    const refused = await commit(owner, ws, againPreview.body.data, 'VALID_ROWS_ONLY');
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('DUPLICATE');

    const grown = await uploadAndPreview(owner, ws, smallCsv('RE', 5));
    expect(grown.body.data.counts).toMatchObject({ rows: 5, valid: 2, duplicates: 3 });
    const res = await commit(owner, ws, grown.body.data, 'VALID_ROWS_ONLY');
    expect(res.body.data.counts.imported).toBe(2);
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(5);
  });

  it('two concurrent confirmations import once; a retried confirm with the same key replays the result', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'concurrent');
    const ws = await owner.createWorkspace();
    const preview = await uploadAndPreview(owner, ws, smallCsv('CC', 20));
    const key = randomUUID();
    const [a, b] = await Promise.all([
      commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY', key),
      commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY'),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBe(409);
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(20);
    // "Network lost during confirm": the client retries with the same key and gets the same answer.
    const retry = await commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY', key);
    if (a.status === 200) {
      expect(retry.status).toBe(200);
      expect(retry.body.data.id).toBe(preview.body.data.id);
      expect(retry.body.data.counts.imported).toBe(20);
    } else {
      expect(retry.status).toBe(409);
    }
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(20);
  });

  it('two different files with overlapping order IDs committed at once never create a duplicate order (T-061)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'overlap');
    const ws = await owner.createWorkspace();
    const p1 = await uploadAndPreview(owner, ws, smallCsv('OV', 10));
    const p2 = await uploadAndPreview(owner, ws, `${smallCsv('OV', 12)}`);
    const [a, b] = await Promise.all([
      commit(owner, ws, p1.body.data, 'VALID_ROWS_ONLY'),
      commit(owner, ws, p2.body.data, 'VALID_ROWS_ONLY'),
    ]);
    expect([a.status, b.status]).toContain(200);
    const count = await testDb().order.count({ where: { workspaceId: ws } });
    const distinct = await testDb().order.groupBy({
      by: ['externalId'],
      where: { workspaceId: ws },
    });
    expect(count).toBe(distinct.length);
    expect(count === 12 || count === 10).toBe(true);
  });

  it('a stale preview cannot be committed after a newer preview (409 VERSION_CONFLICT)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'stale');
    const ws = await owner.createWorkspace();
    const first = await uploadAndPreview(owner, ws, smallCsv('ST', 2));
    const second = await owner.post(`${base(ws)}/${first.body.data.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'DMY',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: first.body.data.version,
    });
    expect(second.body.data.previewRevision).toBe(2);
    expect(second.body.data.counts.invalid).toBe(2); // ISO dates read as DMY are invalid
    expect((await commit(owner, ws, first.body.data, 'VALID_ROWS_ONLY')).body.code).toBe(
      'VERSION_CONFLICT',
    );
  });
});

describe('hostile and malformed files (T-062, T-063, T-064)', () => {
  it('rejects binary, oversized, wrong content types and JSON bodies before parsing', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'hostile');
    const ws = await owner.createWorkspace();
    expect((await upload(owner, ws, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]))).status).toBe(415);
    expect((await upload(owner, ws, 'a,b\n1,2', { type: 'application/json' })).status).toBe(415);
    expect((await upload(owner, ws, Buffer.alloc(IMPORT_LIMITS.maxBytes + 1, 0x61))).status).toBe(
      413,
    );
    const empty = await upload(owner, ws, '');
    expect(empty.status).toBe(422);
    expect(await testDb().importBatch.count({ where: { workspaceId: ws } })).toBe(0);
  });

  it('reports file-level problems: too many rows, unterminated quotes, wrong encoding, duplicate headers, unmapped required fields', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'malformed');
    const ws = await owner.createWorkspace();
    const tooMany = await upload(owner, ws, smallCsv('BIG', IMPORT_LIMITS.maxRows + 1));
    expect(tooMany.status).toBe(201);
    expect(tooMany.body.data.fileErrors[0].code).toBe('TOO_MANY_ROWS');

    const quote = await uploadAndPreview(owner, ws, `${smallCsv('Q', 1)}Q-2,"unterminated\n`);
    expect(quote.status).toBe(422);
    expect(quote.body.errors[0]).toMatchObject({ pointer: '/file', code: 'UNTERMINATED_QUOTE' });

    const cp1256 = Buffer.concat([
      Buffer.from(smallCsv('ENC', 1), 'utf8'),
      Buffer.from([0xe3, 0xd5, 0xd1, 0x0a]),
    ]);
    const encUp = await upload(owner, ws, cp1256);
    expect(encUp.body.data.detectedEncoding).toBe('windows-1256');
    const forcedUtf8 = await owner.post(`${base(ws)}/${encUp.body.data.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: 1,
    });
    expect(forcedUtf8.body.errors[0].code).toBe('ENCODING_MISMATCH');

    const dupHeader = await uploadAndPreview(owner, ws, 'external_id,external_id\n1,2\n');
    expect(dupHeader.body.errors[0].code).toBe('DUPLICATE_HEADER');

    const unmapped = await uploadAndPreview(owner, ws, smallCsv('UM', 1), {
      mapping: { externalId: 'external_id' },
    });
    expect(unmapped.status).toBe(422);
    expect(unmapped.body.errors.map((e: { pointer: string }) => e.pointer)).toContain(
      '/mapping/codAmountDue',
    );
  });

  it('keeps unexpected columns out (reported as ignored), stores formula-like text as text and neutralizes it on export', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'formula');
    const ws = await owner.createWorkspace();
    const header = `${Object.values(TEMPLATE_MAPPING).join(',')},internal_note`;
    const good = `F-1,2026-11-01,=HYPERLINK("http://evil.example"),01001234567,x,Giza,Giza,COD,EGP,S,"@SUM(1+1)",1,250,30,0,280,0,secret`;
    const bad = `F-2,2026-11-01,Name,01001234567,x,Giza,Giza,COD,EGP,S,=cmd|' /C calc'!A0,1,250,30,0,999,0,x`;
    const preview = await uploadAndPreview(owner, ws, `${header}\n${good}\n${bad}\n`);
    expect(preview.body.data.ignoredColumns).toEqual(['internal_note']);
    expect(preview.body.data.counts).toMatchObject({ valid: 1, invalid: 1 });
    const rows = await owner.get(`${base(ws)}/${preview.body.data.id}/rows?filter=ALL`);
    expect(rows.body.data[0].warnings.map((w: { code: string }) => w.code)).toContain(
      'FORMULA_LIKE_TEXT',
    );
    await commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY');
    const order = await testDb().order.findFirstOrThrow({
      where: { workspaceId: ws },
      include: { customer: true, items: true },
    });
    expect(order.customer.displayName).toBe('=HYPERLINK("http://evil.example")');
    expect(order.items[0]?.name).toBe('@SUM(1+1)');
    const report = await owner.get(`${base(ws)}/${preview.body.data.id}/error-report`);
    expect(report.text).toContain(`'=cmd|' /C calc'!A0`);
    expect(report.text).not.toMatch(/(^|,)=cmd/m);
  });
});

describe('import permissions and isolation', () => {
  it('only OWNER and OPERATIONS_MANAGER can import; other workspaces see 404', async () => {
    const t = makeApp();
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      expect((await upload(members[role], ws, smallCsv('P', 1))).status, role).toBe(403);
    }
    const up = await upload(members.OPERATIONS_MANAGER, ws, smallCsv('P', 1));
    expect(up.status).toBe(201);
    expect((await members.VIEWER.get(`${base(ws)}/${up.body.data.id}/error-report`)).status).toBe(
      403,
    );

    const other = await signedInUser(t, 'imp-other');
    const otherWs = await other.createWorkspace();
    expect((await other.get(`${base(otherWs)}/${up.body.data.id}`)).status).toBe(404);
    expect((await other.get(`${base(otherWs)}/${up.body.data.id}/error-report`)).status).toBe(404);
    expect(
      (
        await commit(
          other,
          otherWs,
          { id: up.body.data.id, version: 1, previewRevision: 1 },
          'VALID_ROWS_ONLY',
        )
      ).status,
    ).toBe(404);
  });

  it('a discarded import cannot be committed', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'discard');
    const ws = await owner.createWorkspace();
    const preview = await uploadAndPreview(owner, ws, smallCsv('D', 2));
    const discarded = await owner.post(`${base(ws)}/${preview.body.data.id}/discard`, {
      expectedVersion: preview.body.data.version,
    });
    expect(discarded.body.data.status).toBe('DISCARDED');
    const res = await commit(
      owner,
      ws,
      { ...preview.body.data, version: discarded.body.data.version },
      'VALID_ROWS_ONLY',
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ILLEGAL_TRANSITION');
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(0);
  });

  it('a committed import cannot be discarded, previewed again or committed again (M2 security review)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'finished');
    const ws = await owner.createWorkspace();
    const preview = await uploadAndPreview(owner, ws, smallCsv('FIN', 2));
    const done = await commit(owner, ws, preview.body.data, 'VALID_ROWS_ONLY');
    expect(done.body.data.status).toBe('COMMITTED');
    const batch = done.body.data as { id: string; version: number; previewRevision: number };

    const discard = await owner.post(`${base(ws)}/${batch.id}/discard`, {
      expectedVersion: batch.version,
    });
    expect([discard.status, discard.body.code]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const again = await owner.post(`${base(ws)}/${batch.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: batch.version,
    });
    expect([again.status, again.body.code]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const recommit = await commit(owner, ws, batch, 'VALID_ROWS_ONLY');
    expect(recommit.status).toBe(409);
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(2);
    const stored = await testDb().importBatch.findUniqueOrThrow({ where: { id: batch.id } });
    expect([stored.status, stored.version]).toEqual(['COMMITTED', batch.version]);
  });
});
