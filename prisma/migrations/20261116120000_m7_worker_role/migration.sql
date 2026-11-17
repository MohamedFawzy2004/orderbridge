-- M7 slice 1: the worker runs as ob_worker (docs/06 §2, DR-039, deferred from M3).
-- ob_worker gets exactly ob_app's table and column rights, except the identity tables the worker
-- never needs (password hashes, sessions, reset and invitation tokens). The role itself is created
-- by docker/postgres/init/10-orderbridge.sh (a superuser step; ob_migrator cannot create roles).
-- A drift test fails when a later migration grants ob_app something without ob_worker.
DO $$
DECLARE
  r record;
  app oid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_worker') THEN
    RAISE EXCEPTION 'role ob_worker is missing: run docker/postgres/init/10-orderbridge.sh as a superuser first';
  END IF;
  SELECT oid INTO app FROM pg_roles WHERE rolname = 'ob_app';
  EXECUTE 'GRANT USAGE ON SCHEMA public TO ob_worker';

  FOR r IN
    SELECT c.relname, c.relkind, a.privilege_type
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(c.relacl) a
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p', 'v', 'S')
       AND a.grantee = app
       AND c.relname NOT IN ('users', 'sessions', 'password_resets', 'invitations')
  LOOP
    EXECUTE format('GRANT %s ON %s %I TO ob_worker', r.privilege_type,
                   CASE WHEN r.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.relname);
  END LOOP;

  FOR r IN
    SELECT c.relname, att.attname, a.privilege_type
      FROM pg_attribute att
      JOIN pg_class c ON c.oid = att.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(att.attacl) a
     WHERE n.nspname = 'public'
       AND att.attnum > 0 AND NOT att.attisdropped
       AND a.grantee = app
       AND c.relname NOT IN ('users', 'sessions', 'password_resets', 'invitations')
  LOOP
    EXECUTE format('GRANT %s (%I) ON TABLE %I TO ob_worker', r.privilege_type, r.attname, r.relname);
  END LOOP;
END $$;
