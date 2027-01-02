-- SafeTrip Modules M5 & M6: Finances (expenses, expense_shares, payments, finance_outbox)
-- PostgreSQL 16 (no ORM, snake_case SQL identifiers, UUID v4 primary keys, integer cents)

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES trips(id),
  paid_by UUID NOT NULL REFERENCES users(id),
  created_by UUID NOT NULL REFERENCES users(id),
  label VARCHAR(200) NOT NULL CHECK (char_length(btrim(label)) > 0),
  category VARCHAR(60) NOT NULL CHECK (char_length(btrim(category)) > 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  expense_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_expenses_trip_active_date
  ON expenses (trip_id, expense_date DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_trip_active_category
  ON expenses (trip_id, category)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS expense_shares (
  expense_id UUID NOT NULL REFERENCES expenses(id),
  user_id UUID NOT NULL REFERENCES users(id),
  share_cents INTEGER NOT NULL CHECK (share_cents >= 0),
  PRIMARY KEY (expense_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_expense_shares_user_id
  ON expense_shares (user_id);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES trips(id),
  from_user UUID NOT NULL REFERENCES users(id),
  to_user UUID NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  type VARCHAR(20) NOT NULL CHECK (type IN ('PAYMENT', 'REIMBURSEMENT')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancelled_at TIMESTAMPTZ,
  CONSTRAINT chk_payments_distinct_users CHECK (from_user <> to_user)
);

CREATE INDEX IF NOT EXISTS idx_payments_trip_created
  ON payments (trip_id, created_at DESC);

CREATE TABLE IF NOT EXISTS finance_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_finance_outbox_pending
  ON finance_outbox (created_at)
  WHERE processed_at IS NULL;
