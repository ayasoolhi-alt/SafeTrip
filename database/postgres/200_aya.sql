-- SafeTrip Module M3 (Aya): Participants & Invitations (contacts, invitations)

CREATE TABLE IF NOT EXISTS contacts (
  user_id UUID NOT NULL REFERENCES users(id),
  contact_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, contact_user_id),
  CONSTRAINT chk_contacts_distinct CHECK (user_id <> contact_user_id)
);

CREATE INDEX IF NOT EXISTS idx_contacts_contact_user_id
  ON contacts (contact_user_id);

CREATE TABLE IF NOT EXISTS invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES trips(id),
  email VARCHAR(255) NOT NULL CHECK (char_length(btrim(email)) > 0),
  invited_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(15) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'REFUSED', 'CANCELLED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_invitations_trip_status
  ON invitations (trip_id, status);

CREATE INDEX IF NOT EXISTS idx_invitations_email_lower_status
  ON invitations (LOWER(email), status);
