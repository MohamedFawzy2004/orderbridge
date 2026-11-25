import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ROLES, canReach, grantFor, type Role } from '@orderbridge/contracts';
import { buildRoutes } from '../../src/app.js';
import type { AnyRoute } from '../../src/http/route.js';
import {
  Client,
  ORIGIN,
  makeApp,
  membershipIdOf,
  signedInUser,
  testDb,
  workspaceWithRoles,
} from './harness.js';

/**
 * T-033: the route inventory. Changing the API surface must change this list on purpose, so a new
 * route cannot ship without someone deciding its access rule (and adding it to the matrix below).
 */
const EXPECTED_INVENTORY = [
  'POST /auth/register public',
  'POST /auth/email-verification/confirm public',
  'POST /auth/email-verification/resend session',
  'POST /auth/login public',
  // M7 slice 4: two-step verification (FR-010, SEC-032). Step-up rules are tested in m7-mfa.
  'POST /auth/mfa/challenge public',
  'GET /auth/mfa session',
  'POST /auth/mfa/totp/enroll session',
  'POST /auth/mfa/totp/confirm session',
  'POST /auth/mfa/verify session',
  'POST /auth/mfa/recovery-codes session',
  'POST /auth/mfa/disable session',
  'POST /auth/logout session',
  'GET /auth/session session',
  'GET /auth/sessions session',
  'DELETE /auth/sessions/:sessionId session',
  'POST /auth/sessions/revoke-all session',
  'POST /auth/password-reset/request public',
  'POST /auth/password-reset/confirm public',
  'POST /workspaces session',
  'GET /workspaces/:workspaceId workspace.read',
  'PATCH /workspaces/:workspaceId/settings workspace.settings.manage',
  'GET /workspaces/:workspaceId/members member.read',
  'PATCH /workspaces/:workspaceId/members/:membershipId member.manage',
  'DELETE /workspaces/:workspaceId/members/:membershipId member.manage',
  'GET /workspaces/:workspaceId/invitations member.manage',
  'POST /workspaces/:workspaceId/invitations member.manage',
  'DELETE /workspaces/:workspaceId/invitations/:invitationId member.manage',
  'POST /invitations/preview session',
  'POST /invitations/accept session',
  // M2: orders, CSV import, customer contact reveal (reviewed against docs/07 §3 and M2_PLAN.md).
  'GET /workspaces/:workspaceId/orders order.read',
  // M7 slice 7 (D-6): synchronous CSV exports, FINANCE refused by scope (COD exports only).
  'GET /workspaces/:workspaceId/orders/export export.create',
  'POST /workspaces/:workspaceId/orders order.create',
  'GET /workspaces/:workspaceId/orders/:orderId order.read',
  'PATCH /workspaces/:workspaceId/orders/:orderId order.create',
  'GET /workspaces/:workspaceId/orders/:orderId/timeline order.read',
  'POST /workspaces/:workspaceId/orders/:orderId/transitions order.transition',
  'POST /workspaces/:workspaceId/orders/:orderId/notes note.create',
  'POST /workspaces/:workspaceId/imports order.import',
  'GET /workspaces/:workspaceId/imports/:batchId order.import',
  'POST /workspaces/:workspaceId/imports/:batchId/preview order.import',
  'GET /workspaces/:workspaceId/imports/:batchId/rows order.import',
  'POST /workspaces/:workspaceId/imports/:batchId/commit order.import',
  'POST /workspaces/:workspaceId/imports/:batchId/discard order.import',
  'GET /workspaces/:workspaceId/imports/:batchId/error-report order.import',
  'GET /workspaces/:workspaceId/mapping-profiles order.import',
  'POST /workspaces/:workspaceId/mapping-profiles order.import',
  'POST /workspaces/:workspaceId/customers/:customerId/reveal customer.pii.reveal',
  'POST /workspaces/:workspaceId/customers/:customerId/anonymize data_subject.request.execute',
  'GET /workspaces/:workspaceId/carrier-accounts order.read',
  'POST /workspaces/:workspaceId/carrier-accounts shipment.manage',
  'GET /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/status-mappings status_mapping.manage',
  'POST /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/status-mappings/versions status_mapping.manage',
  'POST /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/re-evaluate-unmapped status_mapping.manage',
  'GET /workspaces/:workspaceId/shipments order.read',
  'POST /workspaces/:workspaceId/orders/:orderId/shipments shipment.manage',
  'GET /workspaces/:workspaceId/shipments/:shipmentId order.read',
  'GET /workspaces/:workspaceId/shipments/:shipmentId/events order.read',
  'POST /workspaces/:workspaceId/shipments/:shipmentId/transitions shipment.manage',
  'POST /workspaces/:workspaceId/shipment-event-imports shipment.import_events',
  'GET /workspaces/:workspaceId/shipment-event-imports/:batchId shipment.import_events',
  'POST /workspaces/:workspaceId/shipment-event-imports/:batchId/preview shipment.import_events',
  'GET /workspaces/:workspaceId/shipment-event-imports/:batchId/rows shipment.import_events',
  'POST /workspaces/:workspaceId/shipment-event-imports/:batchId/commit shipment.import_events',
  'POST /workspaces/:workspaceId/shipment-event-imports/:batchId/discard shipment.import_events',
  'GET /workspaces/:workspaceId/exceptions exception.read',
  'GET /workspaces/:workspaceId/exceptions/export export.create',
  'POST /workspaces/:workspaceId/exceptions exception.create',
  'POST /workspaces/:workspaceId/exceptions/bulk exception.bulk',
  'GET /workspaces/:workspaceId/exceptions/:exceptionId exception.read',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/assign exception.assign',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/unassign exception.assign',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/transitions exception.transition',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/snooze exception.transition',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/escalate exception.transition',
  'POST /workspaces/:workspaceId/exceptions/:exceptionId/notes note.create',
  'GET /workspaces/:workspaceId/business-calendar workspace.read',
  'PUT /workspaces/:workspaceId/business-calendar workspace.settings.manage',
  'GET /workspaces/:workspaceId/sla-policies workspace.read',
  'PUT /workspaces/:workspaceId/sla-policies workspace.settings.manage',
  'GET /workspaces/:workspaceId/return-policy return.read',
  'PUT /workspaces/:workspaceId/return-policy workspace.settings.manage',
  'GET /workspaces/:workspaceId/orders/:orderId/returnable return.create',
  'POST /workspaces/:workspaceId/orders/:orderId/returns return.create',
  'GET /workspaces/:workspaceId/returns return.read',
  'GET /workspaces/:workspaceId/returns/export export.create',
  'GET /workspaces/:workspaceId/returns/:returnId return.read',
  'POST /workspaces/:workspaceId/returns/:returnId/transitions return.cancel',
  'POST /workspaces/:workspaceId/returns/:returnId/receipt return.receive_inspect',
  'POST /workspaces/:workspaceId/returns/:returnId/inspection return.receive_inspect',
  'POST /workspaces/:workspaceId/returns/:returnId/resolution return.resolution.record',
  'POST /workspaces/:workspaceId/returns/:returnId/notes note.create',
  'GET /workspaces/:workspaceId/overview/kpis report.read',
  'GET /workspaces/:workspaceId/reports/shipments-by-governorate order.read',
  'GET /workspaces/:workspaceId/reports/shipment-transitions order.read',
  'GET /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/fee-agreements cod.read',
  'POST /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/fee-agreements cod.fee_agreement.manage',
  'POST /workspaces/:workspaceId/cod/statement-imports cod.statement.import',
  'GET /workspaces/:workspaceId/cod/statement-imports/:importId cod.statement.import',
  'POST /workspaces/:workspaceId/cod/statement-imports/:importId/preview cod.statement.import',
  'GET /workspaces/:workspaceId/cod/statement-imports/:importId/rows cod.statement.import',
  'POST /workspaces/:workspaceId/cod/statement-imports/:importId/commit cod.statement.import',
  'POST /workspaces/:workspaceId/cod/statement-imports/:importId/discard cod.statement.import',
  'GET /workspaces/:workspaceId/cod/statements cod.read',
  'GET /workspaces/:workspaceId/cod/statements/:statementId cod.read',
  'GET /workspaces/:workspaceId/cod/statements/:statementId/lines cod.read',
  'GET /workspaces/:workspaceId/cod/statements/:statementId/review-events cod.read',
  'POST /workspaces/:workspaceId/cod/statements/:statementId/runs cod.match.manage',
  'POST /workspaces/:workspaceId/cod/lines/:lineId/decision cod.match.manage',
  'POST /workspaces/:workspaceId/cod/statements/:statementId/review cod.read',
  'GET /workspaces/:workspaceId/cod/statements/:statementId/export cod.read',
  'GET /workspaces/:workspaceId/cod/adjustments cod.read',
  'POST /workspaces/:workspaceId/cod/adjustments cod.adjustment.create',
  'POST /workspaces/:workspaceId/cod/adjustments/:adjustmentId/review cod.read',
  'GET /workspaces/:workspaceId/shipments/:shipmentId/settlement cod.read',
  'POST /webhooks/woocommerce/:integrationPublicId webhook',
  'GET /workspaces/:workspaceId/integrations integration.health.read',
  'GET /workspaces/:workspaceId/integrations/:integrationId integration.health.read',
  'POST /workspaces/:workspaceId/integrations/woocommerce integration.manage',
  'PUT /workspaces/:workspaceId/integrations/:integrationId/secrets integration.manage',
  'POST /workspaces/:workspaceId/integrations/:integrationId/sync integration.manage',
  'POST /workspaces/:workspaceId/integrations/:integrationId/disable integration.manage',
  'GET /workspaces/:workspaceId/integrations/:integrationId/inbox integration.health.read',
  'GET /workspaces/:workspaceId/jobs jobs.read',
  'GET /workspaces/:workspaceId/jobs/:jobId jobs.read',
  'POST /workspaces/:workspaceId/jobs/:jobId/retry jobs.retry',
  'POST /workspaces/:workspaceId/jobs/:jobId/discard jobs.discard',
  'GET /workspaces/:workspaceId/audit-events audit.read',
  // M8 (FR-053): public, returns only { demoMode }; no workspace, user or configuration detail.
  'GET /meta public',
];

/**
 * Routes where a scoped (`S`) grant does not reach the route at all: the service refuses with 403.
 * Reviewed like the inventory. OPERATIONS_MANAGER's `cod.read` covers the shipment settlement only
 * (docs/02 §5, DR-052); statements, fee agreements and adjustments are FINANCE/OWNER screens.
 * State-changing COD routes are refused the same way but answer 422 first to an empty body.
 */
const SCOPE_REFUSED: Record<string, readonly Role[]> = {
  'GET /workspaces/:workspaceId/carrier-accounts/:carrierAccountId/fee-agreements cod.read': [
    'OPERATIONS_MANAGER',
  ],
  'GET /workspaces/:workspaceId/cod/statements cod.read': ['OPERATIONS_MANAGER'],
  'GET /workspaces/:workspaceId/cod/statements/:statementId cod.read': ['OPERATIONS_MANAGER'],
  'GET /workspaces/:workspaceId/cod/statements/:statementId/lines cod.read': ['OPERATIONS_MANAGER'],
  'GET /workspaces/:workspaceId/cod/statements/:statementId/review-events cod.read': [
    'OPERATIONS_MANAGER',
  ],
  'GET /workspaces/:workspaceId/cod/statements/:statementId/export cod.read': [
    'OPERATIONS_MANAGER',
  ],
  'GET /workspaces/:workspaceId/cod/adjustments cod.read': ['OPERATIONS_MANAGER'],
  // FINANCE's `export.create` is COD statement exports only (docs/02 §5).
  'GET /workspaces/:workspaceId/orders/export export.create': ['FINANCE'],
  'GET /workspaces/:workspaceId/exceptions/export export.create': ['FINANCE'],
  'GET /workspaces/:workspaceId/returns/export export.create': ['FINANCE'],
};

function describeRoute(route: AnyRoute): string {
  const access = route.access.kind === 'workspace' ? route.access.permission : route.access.kind;
  return `${route.method.toUpperCase()} ${route.path} ${access}`;
}

const t0 = makeApp();
const { routes } = buildRoutes({
  config: t0.config,
  db: testDb(),
  logger: undefined as never,
  mailer: t0.mailer,
  background: t0.background,
  now: () => new Date(),
});
const workspaceRoutes = routes.filter((r) => r.access.kind === 'workspace');

function call(client: Client, route: AnyRoute, workspaceId: string) {
  const path = `/api/v1${route.path}`
    .replace(':workspaceId', workspaceId)
    .replace(':membershipId', randomUUID())
    .replace(':invitationId', randomUUID())
    .replace(':sessionId', randomUUID());
  const headers = { Origin: ORIGIN, 'X-OB-CSRF': client.csrf, 'Idempotency-Key': randomUUID() };
  switch (route.method) {
    case 'get':
      return client.agent.get(path);
    case 'delete':
      return client.agent.delete(path).set(headers);
    default:
      // An empty body: allowed requests fail validation (422) or find nothing (404), never mutate.
      return client.agent[route.method](path).set(headers).send({});
  }
}

describe('route inventory (T-033)', () => {
  it('matches the reviewed list, and every route declares an access rule', () => {
    expect(routes.map(describeRoute)).toEqual(EXPECTED_INVENTORY);
  });

  it('lists scope refusals only for real routes whose grant for that role is S', () => {
    for (const [route, roles] of Object.entries(SCOPE_REFUSED)) {
      expect(EXPECTED_INVENTORY, route).toContain(route);
      const permission = route.split(' ')[2] as Parameters<typeof grantFor>[1];
      for (const role of roles) expect(grantFor(role, permission), `${role} ${route}`).toBe('S');
    }
  });
});

describe('role matrix on every workspace route (T-033, FR-006)', () => {
  it('returns 403 exactly where the matrix says N, and never 401/403 where it allows', async () => {
    const t = makeApp();
    const { workspaceId, members } = await workspaceWithRoles(t);
    const failures: string[] = [];
    for (const role of ROLES) {
      for (const route of workspaceRoutes) {
        if (route.access.kind !== 'workspace') continue;
        const res = await call(members[role as Role], route, workspaceId);
        const refused = SCOPE_REFUSED[describeRoute(route)]?.includes(role as Role) ?? false;
        const allowed = canReach(role, route.access.permission) && !refused;
        const ok = allowed
          ? ![401, 403].includes(res.status)
          : res.status === 403 && res.body.code === 'FORBIDDEN';
        if (!ok)
          failures.push(`${role} ${describeRoute(route)} -> ${res.status} ${res.body.code ?? ''}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('refuses every non-public route without a session (401)', async () => {
    const t = makeApp();
    const anon = new Client(t, 'nobody@example.test');
    for (const route of routes.filter((r) => r.access.kind !== 'public')) {
      const res = await call(anon, route, randomUUID());
      if (route.access.kind === 'webhook') {
        // Signature-authenticated, not session-authenticated (SEC-015): an unknown public ID is
        // 404 and nothing is accepted. Signature checks are covered by T-022.
        expect(res.status, describeRoute(route)).toBe(404);
        continue;
      }
      // State-changing requests without CSRF credentials are blocked first; reads say 401.
      expect([401, 403], describeRoute(route)).toContain(res.status);
      if (route.method === 'get') expect(res.status).toBe(401);
    }
  });
});

describe('workspace isolation (T-034)', () => {
  it('a Workspace A member gets the same 404 for a known Workspace B id as for a random id', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'tenant-a');
    await a.createWorkspace('Store A (fictional)');
    const b = await signedInUser(t, 'tenant-b');
    const workspaceB = await b.createWorkspace('Store B (fictional)');
    const failures: string[] = [];
    for (const route of workspaceRoutes) {
      const known = await call(a, route, workspaceB);
      const random = await call(a, route, randomUUID());
      if (
        known.status !== 404 ||
        random.status !== 404 ||
        known.body.code !== random.body.code ||
        known.body.detail !== random.body.detail
      ) {
        failures.push(`${describeRoute(route)} known=${known.status} random=${random.status}`);
      }
    }
    expect(failures).toEqual([]);
    // Malformed ids are the same 404, not a 400 that would distinguish them.
    expect((await a.get('/api/v1/workspaces/not-a-uuid')).status).toBe(404);
  });

  it('cannot act on a Workspace B member or invitation through Workspace A’s path', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'owner-a');
    const workspaceA = await a.createWorkspace('Store A (fictional)');
    const b = await signedInUser(t, 'owner-b');
    const workspaceB = await b.createWorkspace('Store B (fictional)');
    const bMembership = await membershipIdOf(b, workspaceB, b.userId);
    const invite = await b.post(
      `/api/v1/workspaces/${workspaceB}/invitations`,
      { email: 'someone@example.test', role: 'VIEWER' },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(invite.status).toBe(201);
    const invitationB = invite.body.data.id as string;

    const patch = await a.patch(`/api/v1/workspaces/${workspaceA}/members/${bMembership.id}`, {
      role: 'VIEWER',
      expectedVersion: bMembership.version,
    });
    const remove = await a.delete(`/api/v1/workspaces/${workspaceA}/members/${bMembership.id}`);
    const revoke = await a.delete(`/api/v1/workspaces/${workspaceA}/invitations/${invitationB}`);
    expect([patch.status, remove.status, revoke.status]).toEqual([404, 404, 404]);
    // B is untouched.
    const members = await b.get(`/api/v1/workspaces/${workspaceB}/members`);
    expect(members.body.data[0].role).toBe('OWNER');
    const invitations = await b.get(`/api/v1/workspaces/${workspaceB}/invitations`);
    expect(invitations.body.data.map((i: { id: string }) => i.id)).toContain(invitationB);
  });

  it('never trusts a workspaceId in a body', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'mass');
    const workspaceA = await a.createWorkspace();
    const b = await signedInUser(t, 'mass-b');
    const workspaceB = await b.createWorkspace();
    const res = await a.patch(`/api/v1/workspaces/${workspaceA}/settings`, {
      name: 'X',
      expectedVersion: 1,
      workspaceId: workspaceB,
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('UNKNOWN_FIELD');
  });
});
