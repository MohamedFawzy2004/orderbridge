-- Break-glass: reset one user's MFA after a lost authenticator with no recovery codes left
-- (SEC-030, SEC-032; M7 E-2 default: no in-app MFA reset in the MVP). docs/11_DEPLOYMENT.md §9.2.
--
-- Run ONLY with an owner-approved ticket, after an encrypted backup (npm run db:backup), as a named
-- operator login that owns the schema (ob_migrator locally), never as the app role:
--   psql "<operator connection>" -v ON_ERROR_STOP=1 -v user_id=<uuid> -v ticket=<ticket id> \
--        -f scripts/sql/break-glass-mfa-reset.sql
-- Effect, in one transaction: the factor is DISABLED, unused recovery codes are revoked, every
-- session of that user is revoked, and an audit row records the ticket. The user signs in with
-- their password next and must enrol a new factor where the workspace policy requires one.
-- Nothing else (password, memberships, business data) changes.

BEGIN;

SELECT set_config('ob.break_glass_user', :'user_id', true);
SELECT set_config('ob.break_glass_ticket', :'ticket', true);

DO $$
BEGIN
  IF current_setting('ob.break_glass_ticket') !~ '^[A-Za-z0-9._-]{3,64}$' THEN
    RAISE EXCEPTION 'break-glass: a ticket id (3-64 letters, digits, . _ -) is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = current_setting('ob.break_glass_user')::uuid) THEN
    RAISE EXCEPTION 'break-glass: no such user';
  END IF;
END $$;

UPDATE user_mfa
   SET status = 'DISABLED', disabled_at = now(), updated_at = now()
 WHERE user_id = current_setting('ob.break_glass_user')::uuid AND status <> 'DISABLED';

UPDATE mfa_recovery_codes
   SET revoked_at = now()
 WHERE user_id = current_setting('ob.break_glass_user')::uuid
   AND used_at IS NULL AND revoked_at IS NULL;

UPDATE sessions
   SET revoked_at = now()
 WHERE user_id = current_setting('ob.break_glass_user')::uuid AND revoked_at IS NULL;

INSERT INTO audit_events (id, workspace_id, actor_type, actor_user_id, action, category,
                          target_type, target_id, summary_json)
VALUES (gen_random_uuid(), NULL, 'SYSTEM', NULL, 'ops.break_glass_mfa_reset', 'security',
        'user', current_setting('ob.break_glass_user'),
        jsonb_build_object('ticket', current_setting('ob.break_glass_ticket'),
                           'operator', current_user));

COMMIT;
