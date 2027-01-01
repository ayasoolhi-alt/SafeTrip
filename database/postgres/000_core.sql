-- SafeTrip Phase P0-04: Core relational tables (users, trips, trip_members)
-- PostgreSQL 16 (no ORM, snake_case SQL identifiers, UUID v4 primary keys, integer cents)

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) > 0),
  email VARCHAR(255) NOT NULL UNIQUE CHECK (char_length(btrim(email)) > 0),
  password_hash TEXT NOT NULL CHECK (char_length(password_hash) > 0),
  phone VARCHAR(30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
  ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id),
  title VARCHAR(150) NOT NULL CHECK (char_length(btrim(title)) > 0),
  destination VARCHAR(150) NOT NULL CHECK (char_length(btrim(destination)) > 0),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  budget_cents INTEGER NOT NULL DEFAULT 0 CHECK (budget_cents >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'MAD' CHECK (currency ~ '^[A-Z]{3}$'),
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT chk_trips_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_trips_owner_active
  ON trips (owner_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS trip_members (
  trip_id UUID NOT NULL REFERENCES trips(id),
  user_id UUID NOT NULL REFERENCES users(id),
  role VARCHAR(10) NOT NULL CHECK (role IN ('OWNER', 'MEMBER')),
  status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LEFT')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  PRIMARY KEY (trip_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_trip_members_user_active
  ON trip_members (user_id)
  WHERE status = 'ACTIVE';
