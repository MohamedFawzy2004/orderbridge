import { describe, expect, it } from 'vitest';
import { withMigrator, workerTestDb } from './harness.js';

/**
 * M7 slice 1 (DR-039, docs/06 §2): the worker runs as ob_worker, which holds exactly ob_app's
 * table and column rights except on the identity tables. A later migration that grants ob_app a
 * right without granting ob_worker the same one (or the reverse) fails here.
 */
const IDENTITY_TABLES = new Set([
  'users',
  'sessions',
  'password_resets',
  'invitations',
  'user_mfa',
  'mfa_recovery_codes',
  // M7 slice 9 (R-023): sign-in lock-out and credential rate-limit state. The worker only purges
  // idle rows, through ob_purge_idle_throttle() (EXECUTE), never by a table right.
  'auth_throttle',
  'rate_limit_counters',
]);

interface AclRow {
  relname: string;
  col: string | null;
  privilege: string;
  roles: string[];
}

describe('worker database role (ob_worker)', () => {
  it('holds exactly the API role rights, minus the identity tables', async () => {
    const rows = await withMigrator(async (client) => {
      const res = await client.query<AclRow>(`
        WITH acl AS (
          SELECT c.relname, NULL::text AS col, a.privilege_type, r.rolname
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL aclexplode(c.relacl) a
            JOIN pg_roles r ON r.oid = a.grantee
           WHERE n.nspname = 'public' AND r.rolname IN ('ob_app', 'ob_worker')
          UNION ALL
          SELECT c.relname, att.attname, a.privilege_type, r.rolname
            FROM pg_attribute att
            JOIN pg_class c ON c.oid = att.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL aclexplode(att.attacl) a
            JOIN pg_roles r ON r.oid = a.grantee
           WHERE n.nspname = 'public' AND att.attnum > 0 AND NOT att.attisdropped
             AND r.rolname IN ('ob_app', 'ob_worker')
        )
        SELECT relname, col, privilege_type AS privilege,
               array_agg(rolname ORDER BY rolname)::text[] AS roles
          FROM acl GROUP BY relname, col, privilege_type
         ORDER BY relname, col NULLS FIRST, privilege_type`);
      return res.rows;
    });

    expect(rows.length).toBeGreaterThan(50);
    const drift = rows.filter((row) => {
      const expected = IDENTITY_TABLES.has(row.relname) ? ['ob_app'] : ['ob_app', 'ob_worker'];
      return row.roles.join(',') !== expected.join(',');
    });
    expect(drift).toEqual([]);
    // The identity tables really are excluded, and column grants are mirrored too.
    expect(rows.some((r) => r.relname === 'users' && r.roles.includes('ob_worker'))).toBe(false);
    expect(
      rows.find((r) => r.relname === 'outbox_events' && r.col === 'published_at')?.roles,
    ).toEqual(['ob_app', 'ob_worker']);
  });

  it('the worker connection runs as ob_worker and cannot read identity tables', async () => {
    const db = workerTestDb();
    const [who] = await db.$queryRaw<{ current: string; session: string }[]>`
      SELECT current_user AS "current", session_user AS "session"`;
    expect(who?.current).toBe('ob_worker');
    for (const table of IDENTITY_TABLES) {
      await expect(db.$queryRawUnsafe(`SELECT 1 FROM "${table}" LIMIT 1`)).rejects.toThrow(
        /permission denied/,
      );
    }
    // Limit (docs/06 §2): the session user is still ob_app, so SQL running on this connection
    // could RESET ROLE. This guards against mistakes, not against injected SQL; a deployment that
    // needs a hard boundary gives the worker its own ob_worker login (OB_WORKER_PASSWORD).
  });

  it('the API role can switch to ob_worker but does not inherit anything from it', async () => {
    const [membership] = await withMigrator(async (client) => {
      const res = await client.query<{ inherit_option: boolean; set_option: boolean }>(`
        SELECT m.inherit_option, m.set_option
          FROM pg_auth_members m
          JOIN pg_roles r ON r.oid = m.roleid
          JOIN pg_roles u ON u.oid = m.member
         WHERE r.rolname = 'ob_worker' AND u.rolname = 'ob_app'`);
      return res.rows;
    });
    expect(membership).toEqual({ inherit_option: false, set_option: true });
  });
});
