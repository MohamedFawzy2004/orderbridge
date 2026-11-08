#!/bin/sh
# Creates the OrderBridge least-privilege roles and databases (docs/06 §2).
# Runs automatically on first start of the Compose `db` service, and from CI against the
# PostgreSQL service container. Passwords come from the environment, never from this file.
set -eu

: "${OB_MIGRATOR_PASSWORD:?OB_MIGRATOR_PASSWORD is required}"
: "${OB_APP_PASSWORD:?OB_APP_PASSWORD is required}"
: "${OB_READONLY_PASSWORD:?OB_READONLY_PASSWORD is required}"
OB_DATABASES="${OB_DATABASES:-orderbridge_dev orderbridge_test orderbridge_shadow}"

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v migrator_pw="$OB_MIGRATOR_PASSWORD" \
  -v app_pw="$OB_APP_PASSWORD" \
  -v ro_pw="$OB_READONLY_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE ob_migrator LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD %L', :'migrator_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_migrator') \gexec
SELECT format('CREATE ROLE ob_app LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_app') \gexec
SELECT format('CREATE ROLE ob_readonly LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD %L', :'ro_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_readonly') \gexec
-- ob_worker is created in M6 when the worker process exists.
SQL

for db in $OB_DATABASES; do
  psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres -v db="$db" <<'SQL'
SELECT format('CREATE DATABASE %I OWNER ob_migrator', :'db')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
SQL
  case "$db" in
    *_shadow) ;; # migration diffing only; app roles never connect
    *)
      psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres -v db="$db" <<'SQL'
SELECT format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO ob_app', :'db') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO ob_readonly', :'db') \gexec
SQL
      psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname "$db" <<'SQL'
GRANT USAGE ON SCHEMA public TO ob_app, ob_readonly;
SQL
      ;;
  esac
done

echo "OrderBridge roles and databases ready: $OB_DATABASES"
