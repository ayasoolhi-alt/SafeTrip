const postgres = require('../../config/postgres');
const mongodb = require('../../config/mongodb');
const { mapPgError } = require('../../utils/validators');
const { unavailableError } = require('../../utils/errors');

async function listTripsForUser(userId, { period, limit, offset }) {
  const conditions = [
    'tm.user_id = $1',
    "tm.status = 'ACTIVE'",
    't.deleted_at IS NULL',
  ];

  if (period === 'upcoming') {
    conditions.push('t.end_date >= CURRENT_DATE');
  } else if (period === 'past') {
    conditions.push('t.end_date < CURRENT_DATE');
  }

  const whereClause = conditions.join(' AND ');

  try {
    const pool = postgres.getPool();
    const countRes = await pool.query(
      `SELECT COUNT(*)::INTEGER AS total
       FROM trips t
       JOIN trip_members tm ON tm.trip_id = t.id
       WHERE ${whereClause}`,
      [userId]
    );

    const rowsRes = await pool.query(
      `SELECT t.id, t.owner_id, t.title, t.destination, t.start_date, t.end_date,
              t.budget_cents, t.currency, t.description, tm.role
       FROM trips t
       JOIN trip_members tm ON tm.trip_id = t.id
       WHERE ${whereClause}
       ORDER BY t.start_date ASC, t.created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );

    return {
      total: countRes.rows[0].total,
      rows: rowsRes.rows,
    };
  } catch (error) {
    throw mapPgError(error);
  }
}

async function createTripWithOwner({
  ownerId,
  title,
  destination,
  startDate,
  endDate,
  budgetCents,
  currency,
  description,
}) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const tripRes = await client.query(
      `INSERT INTO trips (owner_id, title, destination, start_date, end_date, budget_cents, currency, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, owner_id, title, destination, start_date, end_date, budget_cents, currency, description`,
      [ownerId, title, destination, startDate, endDate, budgetCents, currency, description]
    );

    const trip = tripRes.rows[0];
    await client.query(
      `INSERT INTO trip_members (trip_id, user_id, role, status)
       VALUES ($1, $2, 'OWNER', 'ACTIVE')`,
      [trip.id, ownerId]
    );

    await client.query('COMMIT');
    return trip;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function findActiveTripById(tripId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT id, owner_id, title, destination, start_date, end_date, budget_cents, currency, description
       FROM trips
       WHERE id = $1 AND deleted_at IS NULL`,
      [tripId]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function updateTrip(tripId, { title, destination, startDate, endDate, budgetCents, currency, description }) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `UPDATE trips
       SET title = $2,
           destination = $3,
           start_date = $4,
           end_date = $5,
           budget_cents = $6,
           currency = $7,
           description = $8
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, owner_id, title, destination, start_date, end_date, budget_cents, currency, description`,
      [tripId, title, destination, startDate, endDate, budgetCents, currency, description]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function softDeleteTrip(tripId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `UPDATE trips
       SET deleted_at = NOW()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id`,
      [tripId]
    );
    return res.rows.length > 0;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function findTripDetails(tripId) {
  const db = await mongodb.connect();
  return db.collection('trip_details').findOne({ tripId }, { projection: { _id: 0 } });
}

async function upsertTripDetails(tripId, { tags, practicalInfo, checklist }) {
  let db;
  try {
    db = await mongodb.connect();
  } catch {
    throw unavailableError('Service MongoDB indisponible pour enregistrer les détails du voyage.');
  }

  const doc = {
    tripId,
    tags,
    practicalInfo,
    checklist,
  };

  try {
    await db.collection('trip_details').updateOne(
      { tripId },
      { $set: doc },
      { upsert: true }
    );
    return doc;
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB temporairement indisponible.');
    }
    throw error;
  }
}

module.exports = {
  listTripsForUser,
  createTripWithOwner,
  findActiveTripById,
  updateTrip,
  softDeleteTrip,
  findTripDetails,
  upsertTripDetails,
};
