-- SafeTrip Section 19: Dedicated least-privilege PostgreSQL roles
-- Never hardcode passwords in Git. Pass passwords via session settings:
--   safetrip.pg_owner_password, safetrip.pg_app_password,
--   safetrip.pg_readonly_password, safetrip.pg_repl_password

DO $$
DECLARE
  v_owner_pw TEXT := NULLIF(current_setting('safetrip.pg_owner_password', true), '');
  v_app_pw TEXT := NULLIF(current_setting('safetrip.pg_app_password', true), '');
  v_readonly_pw TEXT := NULLIF(current_setting('safetrip.pg_readonly_password', true), '');
  v_repl_pw TEXT := NULLIF(current_setting('safetrip.pg_repl_password', true), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_owner') THEN
    CREATE ROLE safetrip_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF v_owner_pw IS NOT NULL THEN
    EXECUTE format('ALTER ROLE safetrip_owner WITH PASSWORD %L', v_owner_pw);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_app') THEN
    CREATE ROLE safetrip_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF v_app_pw IS NOT NULL THEN
    EXECUTE format('ALTER ROLE safetrip_app WITH PASSWORD %L', v_app_pw);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_readonly') THEN
    CREATE ROLE safetrip_readonly LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF v_readonly_pw IS NOT NULL THEN
    EXECUTE format('ALTER ROLE safetrip_readonly WITH PASSWORD %L', v_readonly_pw);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safetrip_repl') THEN
    CREATE ROLE safetrip_repl LOGIN REPLICATION NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF v_repl_pw IS NOT NULL THEN
    EXECUTE format('ALTER ROLE safetrip_repl WITH PASSWORD %L', v_repl_pw);
  END IF;
END
$$;

ALTER TABLE users OWNER TO safetrip_owner;
ALTER TABLE trips OWNER TO safetrip_owner;
ALTER TABLE trip_members OWNER TO safetrip_owner;
ALTER TABLE contacts OWNER TO safetrip_owner;
ALTER TABLE invitations OWNER TO safetrip_owner;
