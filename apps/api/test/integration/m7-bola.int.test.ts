import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildRoutes } from '../../src/app.js';
import type { AnyRoute } from '../../src/http/route.js';
import { smallCsv } from '../fixtures/orders.js';
import {
  addFeeAgreement,
  deliveredCodShipment,
  finalize,
  importStatement,
  linesOf,
  previewStatement,
  statementCsv,
} from './cod-harness.js';
import type { Client } from './harness.js';
import { ORIGIN, addMember, makeApp, membershipIdOf, signedInUser, testDb } from './harness.js';
import {
  addShipment,
  applyEvent,
  base,
  createCarrier,
  key,
  makeWorker,
  orderIn,
} from './m3-harness.js';
import { backfillContext, connectStore, fakeStore, randomWebhookSecret } from './m6-harness.js';

/**
 * T-033/T-034 at record level (M7 slice 9, SEC-008, API1:2023 BOLA). A member of Workspace A calls
 * every workspace route through A's own path, but with the ids of real Workspace B records: in the
 * path, and in body fields that reference other records. The answer must be the same as for random
 * ids (status, code and detail, ids masked), so B's records can be neither reached nor detected;
 * afterwards every workspace-scoped row of B is unchanged.
 *
 * Request bodies are generated from each route's own schema, so most requests pass validation and
 * reach the record lookup. The routes whose generated body still fails validation are listed below
 * and reviewed: for those, a hand-written valid body is sent instead.
 */

type Json = Record<string, unknown>;

/** Record ids of Workspace B, by path parameter or body field name. */
type Ids = Record<string, string>;

const ISO = '2026-11-01T10:00:00.000Z';

/** A minimal instance of a JSON schema (Zod `toJSONSchema`, input side). */
function sample(schema: Json, name: string, ids: Ids, defs: Json): unknown {
  if (typeof schema.$ref === 'string') {
    const ref = schema.$ref.split('/').pop() ?? '';
    return sample((defs[ref] ?? {}) as Json, name, ids, defs);
  }
  if ('const' in schema) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  for (const k of ['anyOf', 'oneOf'] as const) {
    const branches = schema[k] as Json[] | undefined;
    if (branches?.length) {
      const nonNull = branches.find((b) => b.type !== 'null') ?? branches[0]!;
      return sample(nonNull, name, ids, defs);
    }
  }
  if (Array.isArray(schema.allOf)) {
    return Object.assign(
      {},
      ...(schema.allOf as Json[]).map((s) => sample(s, name, ids, defs) as object),
    );
  }
  const type = Array.isArray(schema.type)
    ? (schema.type as string[]).find((t) => t !== 'null')
    : (schema.type as string | undefined);
  switch (type) {
    case 'object': {
      const props = (schema.properties ?? {}) as Record<string, Json>;
      const out: Json = {};
      for (const prop of (schema.required ?? []) as string[]) {
        out[prop] = sample(props[prop] ?? {}, prop, ids, defs);
      }
      return out;
    }
    case 'array': {
      const min = Math.max(1, Number(schema.minItems ?? 1));
      const item = (schema.items ?? {}) as Json;
      const singular = name.endsWith('Ids') ? `${name.slice(0, -3)}Id` : name;
      return Array.from({ length: min }, () => sample(item, singular, ids, defs));
    }
    case 'integer':
    case 'number': {
      if (name === 'expectedVersion' || name === 'basedOnVersion' || name === 'previewRevision')
        return 1;
      const min = schema.minimum ?? schema.exclusiveMinimum;
      return typeof min === 'number' ? Math.ceil(min) + (schema.exclusiveMinimum ? 1 : 0) : 1;
    }
    case 'boolean':
      return false;
    case 'string': {
      if (schema.format === 'uuid') return ids[name] ?? randomUUID();
      if (schema.format === 'date-time') return ISO;
      if (schema.format === 'date') return '2026-11-01';
      if (schema.format === 'email') return 'someone@example.test';
      if (schema.format === 'uri' || schema.format === 'url') return 'https://shop.example.test';
      const pattern = String(schema.pattern ?? '');
      if (pattern.includes('\\d')) return '1';
      const min = Number(schema.minLength ?? 1);
      return 'Fictional'.padEnd(Math.max(min, 1), 'x').slice(0, Number(schema.maxLength ?? 64));
    }
    default:
      return {};
  }
}

function bodyFor(route: AnyRoute, ids: Ids): Json | undefined {
  if (!route.body) return undefined;
  const schema = z.toJSONSchema(route.body, { io: 'input', unrepresentable: 'any' }) as Json;
  return sample(schema, '', ids, (schema.$defs ?? {}) as Json) as Json;
}

function queryFor(route: AnyRoute, ids: Ids): string {
  if (!route.query) return '';
  const schema = z.toJSONSchema(route.query, { io: 'input', unrepresentable: 'any' }) as Json;
  const q = sample(schema, '', ids, (schema.$defs ?? {}) as Json) as Json;
  const entries = Object.entries(q).map(([k, v]) => [k, String(v)]);
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
}

/** Path parameter → which id of B it takes. `:batchId` depends on the import kind. */
function pathFor(route: AnyRoute, workspaceId: string, ids: Ids): string {
  return `/api/v1${route.path}`
    .replace(':workspaceId', workspaceId)
    .replace(
      ':batchId',
      route.path.includes('shipment-event-imports')
        ? (ids.eventBatchId ?? randomUUID())
        : (ids.orderBatchId ?? randomUUID()),
    )
    .replace(/:(\w+)/g, (_m, p: string) => ids[p] ?? randomUUID());
}

/**
 * Hand-written valid bodies, for routes whose generated body fails validation (reviewed): money
 * patterns, reason-code casing, and cross-field rules the generator cannot see.
 */
const MANUAL_BODY: Record<string, (ids: Ids) => Json> = {
  'POST /workspaces/:workspaceId/returns/:returnId/resolution': () => ({
    type: 'REFUND_DECISION',
    refundDecisionMinor: '1000',
    expectedVersion: 1,
  }),
  'POST /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/fee-agreements': () => ({
    fixedFeeMinor: '5000',
    percentFeeBps: 0,
    effectiveFrom: '2026-01-01',
    basedOnVersion: 1,
  }),
  'POST /workspaces/:workspaceId/cod/adjustments': (ids) => ({
    shipmentId: ids.shipmentId,
    originalLineId: ids.lineId,
    amountMinor: '-95000',
    reasonCode: 'CARRIER_REVERSAL',
    note: 'Fictional carrier reversal',
  }),
  'PUT /workspaces/:workspaceId/integrations/:integrationId/secrets': () => ({
    webhookSecret: randomWebhookSecret(),
    expectedVersion: 1,
  }),
};

/** Routes that answer 200 with a per-item result instead of 404 (bulk), compared in full. */
const PER_ITEM = new Set(['POST /workspaces/:workspaceId/exceptions/bulk']);

function send(client: Client, route: AnyRoute, path: string, body: Json | undefined) {
  const headers = { Origin: ORIGIN, 'X-OB-CSRF': client.csrf, 'Idempotency-Key': randomUUID() };
  switch (route.method) {
    case 'get':
      return client.agent.get(path);
    case 'delete':
      return client.agent.delete(path).set(headers);
    default:
      return route.upload
        ? client.agent[route.method](path)
            .set({ ...headers, 'Content-Type': route.upload.contentTypes[0] ?? 'text/csv' })
            .send(Buffer.from(smallCsv('BOLA', 1)))
        : client.agent[route.method](path)
            .set(headers)
            .send(body ?? {});
  }
}

const describeRoute = (r: AnyRoute) => `${r.method.toUpperCase()} ${r.path}`;
const mask = (text: unknown) =>
  String(text ?? '').replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    '<id>',
  );

/** Every row of every workspace-scoped table of `workspaceId`, hashed per table. */
async function snapshot(workspaceId: string) {
  const tables = await testDb().$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'workspace_id'
      -- Worker queues: another test file's worker may claim B's due jobs at any time.
      AND table_name NOT IN ('jobs', 'outbox_events', 'inbox_events')
    ORDER BY table_name`;
  const out: Record<string, string> = {};
  for (const { table_name } of tables) {
    const [row] = await testDb().$queryRawUnsafe<{ n: bigint; h: string | null }[]>(
      `SELECT count(*) AS n, md5(string_agg(t::text, '|' ORDER BY t::text)) AS h
       FROM "${table_name}" t WHERE workspace_id = $1::uuid`,
      workspaceId,
    );
    out[table_name] = `${row?.n ?? 0}:${row?.h ?? ''}`;
  }
  return out;
}

describe('record-level isolation (T-034, BOLA)', () => {
  it('Workspace B records are unreachable and undetectable through Workspace A on every route', async () => {
    const store = fakeStore();
    const t = makeApp({}, { integrationNet: store.net });

    // Workspace A: the caller is its OWNER, the widest grant.
    const a = await signedInUser(t, 'bola-a');
    const workspaceA = await a.createWorkspace('Store A (fictional)');

    // Workspace B: one real record behind every path parameter.
    const ownerB = await signedInUser(t, 'bola-b');
    const ws = await ownerB.createWorkspace('Store B (fictional)');
    const financeB = await signedInUser(t, 'bola-b-fin');
    await addMember(t, ownerB, ws, financeB, 'FINANCE');
    const carrier = await createCarrier(ownerB, ws);
    expect((await addFeeAgreement(ownerB, ws, carrier)).status).toBe(201);
    const delivered = await deliveredCodShipment(ownerB, ws, carrier);
    const detail = await ownerB.get(`${base(ws)}/orders/${delivered.order.id}`);
    const orderItemId = (detail.body.data.items as { id: string }[])[0]!.id;
    const ret = await ownerB.post(
      `${base(ws)}/orders/${delivered.order.id}/returns`,
      { items: [{ orderItemId, quantity: 1, reasonCode: 'CHANGED_MIND' }] },
      key(),
    );
    expect(ret.status, ret.text).toBe(201);

    const failed = await orderIn(ownerB, ws);
    const failedShipment = await addShipment(ownerB, ws, failed.id, carrier);
    await applyEvent(ws, failedShipment.id, 'PICKED_UP', '2026-11-10T08:00:00Z');
    await applyEvent(ws, failedShipment.id, 'DELIVERY_FAILED', '2026-11-11T08:00:00Z');

    const statementId = await importStatement(
      ownerB,
      ws,
      carrier,
      statementCsv([{ key: 'B1', tracking: delivered.tracking, net: '950.00' }]),
    );
    await finalize(ownerB, financeB, ws, statementId);
    const [line] = await linesOf(ownerB, ws, statementId);
    const adjustment = await ownerB.post(
      `${base(ws)}/cod/adjustments`,
      {
        shipmentId: delivered.shipment.id,
        originalLineId: line!.id,
        amountMinor: '-95000',
        reasonCode: 'CARRIER_REVERSAL',
        note: 'Fictional carrier reversal',
      },
      key(),
    );
    expect(adjustment.status, adjustment.text).toBe(201);
    const pendingStatement = await previewStatement(
      ownerB,
      ws,
      carrier,
      statementCsv([{ key: 'B2', tracking: failedShipment.id, net: '1.00' }]),
    );

    const upload = (path: string, csv: string) =>
      ownerB.agent
        .post(path)
        .set({
          Origin: ORIGIN,
          'X-OB-CSRF': ownerB.csrf,
          'Idempotency-Key': randomUUID(),
          'Content-Type': 'text/csv',
        })
        .send(Buffer.from(csv, 'utf8'));
    const orderBatch = await upload(`${base(ws)}/imports?fileName=b.csv`, smallCsv('BOLAB', 2));
    expect(orderBatch.status, orderBatch.text).toBe(201);
    const eventBatch = await upload(
      `${base(ws)}/shipment-event-imports?carrierAccountId=${carrier}&fileName=b.csv`,
      `tracking_number,status,occurred_at\n${delivered.tracking},TRANSIT,2026-11-01T10:00:00Z\n`,
    );
    expect(eventBatch.status, eventBatch.text).toBe(201);

    const connected = await connectStore(ownerB, ws, store);
    expect(connected.res.status, connected.res.text).toBe(201);
    await makeWorker(0, { integrations: backfillContext(t, store) }).settle(ws);

    const exception = await testDb().exception.findFirst({ where: { workspaceId: ws } });
    const job = await testDb().job.findFirst({ where: { workspaceId: ws } });
    const customer = await testDb().order.findUniqueOrThrow({
      where: { id: delivered.order.id },
      select: { customerId: true },
    });
    const invite = await ownerB.post(
      `${base(ws)}/invitations`,
      { email: 'invitee@example.test', role: 'VIEWER' },
      key(),
    );
    expect(invite.status).toBe(201);
    const membership = await membershipIdOf(ownerB, ws, financeB.userId);
    expect(exception && job).toBeTruthy();

    const ids: Ids = {
      orderId: delivered.order.id,
      customerId: customer.customerId,
      carrierAccountId: carrier,
      shipmentId: delivered.shipment.id,
      exceptionId: exception!.id,
      returnId: ret.body.data.id,
      orderItemId,
      orderBatchId: orderBatch.body.data.id,
      eventBatchId: eventBatch.body.data.id,
      importId: pendingStatement.path.split('/').pop()!,
      statementId,
      lineId: line!.id,
      originalLineId: line!.id,
      adjustmentId: adjustment.body.data.id,
      integrationId: connected.integration.id,
      jobId: job!.id,
      membershipId: membership.id,
      assigneeMembershipId: membership.id,
      invitationId: invite.body.data.id,
    };

    const { routes } = buildRoutes({
      config: t.config,
      db: testDb(),
      logger: undefined as never,
      mailer: t.mailer,
      background: t.background,
      now: () => new Date(),
    });
    const before = await snapshot(ws);

    const failures: string[] = [];
    const validationFirst: string[] = [];
    const exercised: string[] = [];
    for (const route of routes.filter((r) => r.access.kind === 'workspace')) {
      const known = { ...ids };
      const random = Object.fromEntries(Object.keys(ids).map((k) => [k, randomUUID()]));
      const params = (route.path.match(/:\w+/g) ?? []).filter((p) => p !== ':workspaceId');
      const manual = MANUAL_BODY[describeRoute(route)];
      const knownBody = manual ? manual(known) : bodyFor(route, known);
      const randomBody = manual ? manual(random) : bodyFor(route, random);
      const references =
        params.length > 0 || JSON.stringify(knownBody ?? {}) !== JSON.stringify(randomBody ?? {});
      if (!references) continue;
      exercised.push(describeRoute(route));
      const q = queryFor(route, known);
      const rq = queryFor(route, random);
      const k = await send(a, route, pathFor(route, workspaceA, known) + q, knownBody);
      const r = await send(a, route, pathFor(route, workspaceA, random) + rq, randomBody);
      // Whole bodies are compared, ids masked: status, code, detail and any per-item result.
      const same =
        k.status === r.status && mask(JSON.stringify(k.body)) === mask(JSON.stringify(r.body));
      const expected = PER_ITEM.has(describeRoute(route)) ? [200] : [404, 422];
      if (!same || !expected.includes(k.status)) {
        failures.push(
          `${describeRoute(route)} known=${k.status} ${k.body?.code ?? ''} random=${r.status} ${r.body?.code ?? ''}`,
        );
      }
      // A 422 counts only when it names the unknown reference (`*_NOT_FOUND` on the field, as for
      // a random id); any other 422 means the lookup was never reached.
      const errors = (k.body?.errors ?? []) as { code?: string }[];
      if (k.status === 422 && !errors.some((e) => e.code?.endsWith('_NOT_FOUND')))
        validationFirst.push(`${describeRoute(route)} ${mask(k.text)}`);
    }

    if (process.env.BOLA_DIAG) {
      console.log(JSON.stringify({ exercised, validationFirst, failures }, null, 1));
    }
    // Every route with a record path parameter, plus the body-reference routes, was exercised.
    expect(exercised.length).toBeGreaterThanOrEqual(69);
    expect(failures).toEqual([]);
    expect(validationFirst).toEqual([]);
    expect(await snapshot(ws)).toEqual(before);
  }, 300_000);
});
