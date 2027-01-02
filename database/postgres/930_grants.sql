-- SafeTrip Section 19: Finance module table ownership and least-privilege grants
-- (expenses, expense_shares, payments, finance_outbox)

ALTER TABLE expenses OWNER TO safetrip_owner;
ALTER TABLE expense_shares OWNER TO safetrip_owner;
ALTER TABLE payments OWNER TO safetrip_owner;
ALTER TABLE finance_outbox OWNER TO safetrip_owner;

REVOKE ALL ON TABLE expenses, expense_shares, payments, finance_outbox
  FROM PUBLIC, safetrip_app, safetrip_readonly, safetrip_repl;

-- expenses & payments use soft delete (deleted_at / cancelled_at);
-- expense_shares supports full split replacement on expense updates.
GRANT SELECT, INSERT, UPDATE ON TABLE expenses, payments, finance_outbox TO safetrip_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE expense_shares TO safetrip_app;

-- safetrip_readonly: read-only inspection
GRANT SELECT ON TABLE expenses, expense_shares, payments, finance_outbox TO safetrip_readonly;
