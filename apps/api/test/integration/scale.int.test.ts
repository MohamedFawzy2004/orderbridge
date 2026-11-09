import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { TEMPLATE_MAPPING, smallCsv } from '../fixtures/orders.js';
import { ORIGIN, makeApp, signedInUser, testDb, type Client } from './harness.js';

/**
 * Scale check from the M2 brief: at least 5,000 fictional orders across 2 workspaces. Orders are
 * created through the real CSV import path. All rows in a file share one placed_at, so the walk also
 * proves the (placedAt, id) tiebreak keeps pages stable. Timings are local and indicative only.
 */
async function importOrders(client: Client, ws: string, prefix: string, count: number) {
  const up = await client.agent
    .post(`/api/v1/workspaces/${ws}/imports?fileName=${prefix}.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(smallCsv(prefix, count)));
  expect(up.status).toBe(201);
  const preview = await client.post(`/api/v1/workspaces/${ws}/imports/${up.body.data.id}/preview`, {
    encoding: 'utf-8',
    delimiter: ',',
    dateFormat: 'ISO',
    mapping: TEMPLATE_MAPPING,
    expectedVersion: 1,
  });
  expect(preview.body.data.counts.valid).toBe(count);
  const started = performance.now();
  const commit = await client.post(
    `/api/v1/workspaces/${ws}/imports/${up.body.data.id}/commit`,
    { mode: 'ALL_OR_NOTHING', previewRevision: 1, expectedVersion: preview.body.data.version },
    { 'Idempotency-Key': randomUUID() },
  );
  expect(commit.status).toBe(200);
  return performance.now() - started;
}

async function walk(client: Client, ws: string, query = '') {
  const ids: string[] = [];
  const timings: number[] = [];
  let cursor: string | null = null;
  do {
    const started = performance.now();
    const res = await client.get(
      `/api/v1/workspaces/${ws}/orders?limit=100${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    timings.push(performance.now() - started);
    expect(res.status).toBe(200);
    ids.push(...res.body.data.map((o: { id: string }) => o.id));
    cursor = res.body.page.nextCursor;
  } while (cursor);
  return { ids, timings };
}

const p95 = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0;

describe('scale: 5,000 orders across 2 workspaces', () => {
  it('pages every order exactly once, in a deterministic order, with no cross-workspace leakage', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'scale-a');
    const wsA = await a.createWorkspace('Scale A (fictional)');
    const b = await signedInUser(t, 'scale-b');
    const wsB = await b.createWorkspace('Scale B (fictional)');

    const commitA = await importOrders(a, wsA, 'SA', 3000);
    const commitB = await importOrders(b, wsB, 'SB', 2000);
    const db = testDb();
    expect(await db.order.count({ where: { workspaceId: wsA } })).toBe(3000);
    expect(await db.order.count({ where: { workspaceId: wsB } })).toBe(2000);

    const first = await a.get(`/api/v1/workspaces/${wsA}/orders?includeCount=true`);
    expect(first.body.page).toMatchObject({ limit: 50, totalCount: 3000, hasMore: true });
    expect(first.body.data).toHaveLength(50);

    const walkA = await walk(a, wsA);
    expect(walkA.ids).toHaveLength(3000);
    expect(new Set(walkA.ids).size).toBe(3000);
    const idsB = new Set(
      (await db.order.findMany({ where: { workspaceId: wsB }, select: { id: true } })).map(
        (o) => o.id,
      ),
    );
    expect(walkA.ids.some((id) => idsB.has(id))).toBe(false);
    // Deterministic: a second walk returns the same sequence.
    expect((await walk(a, wsA)).ids).toEqual(walkA.ids);

    // Stability under writes: new orders arriving mid-walk do not duplicate or skip existing ones.
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res = await b.get(
        `/api/v1/workspaces/${wsB}/orders?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      ids.push(...res.body.data.map((o: { id: string }) => o.id));
      cursor = res.body.page.nextCursor;
      pages += 1;
      if (pages === 3) await importOrders(b, wsB, 'SBNEW', 25);
    } while (cursor);
    const original = ids.filter((id) => idsB.has(id));
    expect(original).toHaveLength(2000);
    expect(new Set(ids).size).toBe(ids.length);

    const filtered = await walk(b, wsB, '&status=CONFIRMED&q=SB-1');
    expect(filtered.ids.length).toBeGreaterThan(0);

    // Indicative local timings (not a benchmark; see the M2 report for machine details).
    console.info(
      JSON.stringify({
        scaleTimingsMs: {
          commit3000: Math.round(commitA),
          commit2000: Math.round(commitB),
          listPageP95: Math.round(p95(walkA.timings)),
          listPageMax: Math.round(Math.max(...walkA.timings)),
          pages: walkA.timings.length,
        },
      }),
    );
    expect(p95(walkA.timings)).toBeLessThan(1000);
  }, 180_000);
});

describe('NFR-003: preview of a 5,000-row file', () => {
  it('previews the row cap within 30 s and creates no orders', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'preview-5k');
    const ws = await owner.createWorkspace('Preview 5k (fictional)');
    const up = await owner.agent
      .post(`/api/v1/workspaces/${ws}/imports?fileName=P5K.csv`)
      .set({
        Origin: ORIGIN,
        'X-OB-CSRF': owner.csrf,
        'Idempotency-Key': randomUUID(),
        'Content-Type': 'text/csv',
      })
      .send(Buffer.from(smallCsv('P5K', 5000)));
    expect(up.status).toBe(201);
    const started = performance.now();
    const preview = await owner.post(
      `/api/v1/workspaces/${ws}/imports/${up.body.data.id}/preview`,
      {
        encoding: 'utf-8',
        delimiter: ',',
        dateFormat: 'ISO',
        mapping: TEMPLATE_MAPPING,
        expectedVersion: 1,
      },
    );
    const elapsed = performance.now() - started;
    expect(preview.status).toBe(200);
    expect(preview.body.data.counts).toMatchObject({ rows: 5000, valid: 5000, imported: 0 });
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(0);
    console.info(JSON.stringify({ preview5000Ms: Math.round(elapsed) }));
    expect(elapsed).toBeLessThan(30_000);
  }, 120_000);
});
