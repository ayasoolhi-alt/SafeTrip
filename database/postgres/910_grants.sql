-- SafeTrip Section 19: Base database/schema grants & Lot Inas grants (users, trips, trip_members)

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE safetrip FROM PUBLIC;

GRANT CONNECT, TEMP ON DATABASE safetrip TO safetrip_owner;
GRANT CONNECT ON DATABASE safetrip TO safetrip_app, safetrip_readonly;
GRANT USAGE, CREATE ON SCHEMA public TO safetrip_owner;
GRANT USAGE ON SCHEMA public TO safetrip_app, safetrip_readonly;

REVOKE ALL ON TABLE users, trips, trip_members FROM PUBLIC, safetrip_app, safetrip_readonly, safetrip_repl;

-- safetrip_app: SELECT, INSERT, UPDATE only (trips use soft delete deleted_at; members use status = LEFT)
GRANT SELECT, INSERT, UPDATE ON TABLE users, trips, trip_members TO safetrip_app;

-- safetrip_readonly: read-only inspection
GRANT SELECT ON TABLE users, trips, trip_members TO safetrip_readonly;
