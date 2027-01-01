#!/bin/sh
set -eu

REPL_USER="${PG_REPL_USER:-safetrip_repl}"

# Authorize replication connections on the Docker HA subnet using scram-sha-256
printf '\nhost replication %s 0.0.0.0/0 scram-sha-256\n' "$REPL_USER" >> "$PGDATA/pg_hba.conf"

# Synchronize least-privilege passwords in the HA primary instance from runtime environment
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "${PGDATABASE:-safetrip}" \
  -v owner_pw="${PG_OWNER_PASSWORD:-}" \
  -v app_pw="${PG_PASSWORD:-}" \
  -v readonly_pw="${PG_READONLY_PASSWORD:-}" \
  -v repl_pw="${PG_REPL_PASSWORD:-}" \
  -v repl_user="$REPL_USER" <<'EOSQL'
SELECT set_config('safetrip.pg_owner_password', NULLIF(:'owner_pw', ''), false);
SELECT set_config('safetrip.pg_app_password', NULLIF(:'app_pw', ''), false);
SELECT set_config('safetrip.pg_readonly_password', NULLIF(:'readonly_pw', ''), false);
SELECT set_config('safetrip.pg_repl_password', NULLIF(:'repl_pw', ''), false);

DO $$
DECLARE
  v_owner_pw TEXT := NULLIF(current_setting('safetrip.pg_owner_password', true), '');
  v_app_pw TEXT := NULLIF(current_setting('safetrip.pg_app_password', true), '');
  v_readonly_pw TEXT := NULLIF(current_setting('safetrip.pg_readonly_password', true), '');
  v_repl_pw TEXT := NULLIF(current_setting('safetrip.pg_repl_password', true), '');
BEGIN
  IF v_owner_pw IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_owner') THEN
    EXECUTE format('ALTER ROLE safetrip_owner WITH PASSWORD %L', v_owner_pw);
  END IF;
  IF v_app_pw IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_app') THEN
    EXECUTE format('ALTER ROLE safetrip_app WITH PASSWORD %L', v_app_pw);
  END IF;
  IF v_readonly_pw IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_readonly') THEN
    EXECUTE format('ALTER ROLE safetrip_readonly WITH PASSWORD %L', v_readonly_pw);
  END IF;
  IF v_repl_pw IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_repl') THEN
    EXECUTE format('ALTER ROLE safetrip_repl WITH PASSWORD %L', v_repl_pw);
  END IF;
END
$$;
EOSQL
