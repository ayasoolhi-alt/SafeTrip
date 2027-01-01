-- SafeTrip Section 19: Lot Aya grants (contacts, invitations)

REVOKE ALL ON TABLE contacts, invitations FROM PUBLIC, safetrip_app, safetrip_readonly, safetrip_repl;

-- contacts supports physical removal (DELETE /api/contacts/:userId); invitations uses status transitions
GRANT SELECT, INSERT, DELETE ON TABLE contacts TO safetrip_app;
GRANT SELECT, INSERT, UPDATE ON TABLE invitations TO safetrip_app;

GRANT SELECT ON TABLE contacts, invitations TO safetrip_readonly;
