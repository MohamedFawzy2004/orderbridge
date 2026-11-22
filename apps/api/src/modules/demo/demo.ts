import type { Db, Tx } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { Mailer, MailMessage } from '../../infra/mailer.js';
import type { IntegrationNet } from '../integrations/index.js';

/**
 * Fictional demo mode (M8: FR-053, SEC-028, US-047, T-072; default list in DR-058).
 *
 * The demo runs on its own database holding fictional workspaces only. Visitors share the seeded
 * role accounts, so actions that change an account, the team, a storefront connection or erase
 * data are refused with 403 `DEMO_RESTRICTED`. Everything operational (orders, shipments, issues,
 * returns, COD) works. No email leaves the process and no storefront is called.
 */

/** Refused in demo mode: `METHOD path`, with the path as the route declares it under `/api/v1`. */
export const DEMO_BLOCKED_ROUTES: readonly string[] = [
  // Accounts: sign-up, mail-based flows and the second factor of the shared accounts.
  'POST /auth/register',
  'POST /auth/email-verification/resend',
  'POST /auth/password-reset/request',
  'POST /auth/password-reset/confirm',
  'POST /auth/mfa/totp/enroll',
  'POST /auth/mfa/totp/confirm',
  'POST /auth/mfa/disable',
  'POST /auth/mfa/recovery-codes',
  // Other visitors share the same accounts: no one signs everyone else out.
  'POST /auth/sessions/revoke-all',
  'DELETE /auth/sessions/:sessionId',
  // Workspaces and the team.
  'POST /workspaces',
  'PATCH /workspaces/:workspaceId/settings',
  'PATCH /workspaces/:workspaceId/members/:membershipId',
  'DELETE /workspaces/:workspaceId/members/:membershipId',
  'POST /workspaces/:workspaceId/invitations',
  'DELETE /workspaces/:workspaceId/invitations/:invitationId',
  // Storefront connections (no outbound calls).
  'POST /workspaces/:workspaceId/integrations/woocommerce',
  'PUT /workspaces/:workspaceId/integrations/:integrationId/secrets',
  'POST /workspaces/:workspaceId/integrations/:integrationId/sync',
  'POST /workspaces/:workspaceId/integrations/:integrationId/disable',
  // Irreversible erasure.
  'POST /workspaces/:workspaceId/customers/:customerId/anonymize',
];

const blocked = new Set(DEMO_BLOCKED_ROUTES);

export function isDemoBlocked(method: string, path: string): boolean {
  return blocked.has(`${method.toUpperCase()} ${path}`);
}

/** SEC-028: demo mode refuses to start next to real workspaces. */
export class DemoGuardError extends Error {
  constructor(readonly nonDemoWorkspaces: number) {
    super(
      `DEMO_MODE refused: this database has ${nonDemoWorkspaces} workspace(s) that are not demo ` +
        'workspaces. Run the demo only on its own fictional database (npm run demo:reset).',
    );
    this.name = 'DemoGuardError';
  }
}

export async function assertDemoDatabase(db: Db | Tx): Promise<void> {
  const rows = await db.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS "count" FROM "workspaces" WHERE "is_demo" = false`;
  const count = Number(rows[0]?.count ?? 0n);
  if (count > 0) throw new DemoGuardError(count);
}

/** Demo mail goes nowhere: the log records only that a message of this kind was not sent. */
export class DemoLogMailer implements Mailer {
  constructor(private readonly logger: Logger) {}
  async send(message: MailMessage): Promise<void> {
    this.logger.info({ mailKind: message.kind }, 'demo mode: email not sent');
  }
}

const refuse = async (): Promise<never> => {
  throw new Error('demo mode: outbound storefront calls are switched off');
};

/** The API's store network in demo mode: every lookup and request is refused. */
export const demoIntegrationNet: IntegrationNet = { resolve: refuse, transport: refuse };
