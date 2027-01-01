-- SafeTrip Module M1 & M2 (Inas): Additional indexes for user lookups and trip listings
-- Core tables users, trips, and trip_members are defined in 000_core.sql.

CREATE INDEX IF NOT EXISTS idx_trips_dates_active
  ON trips (start_date, end_date)
  WHERE deleted_at IS NULL;
