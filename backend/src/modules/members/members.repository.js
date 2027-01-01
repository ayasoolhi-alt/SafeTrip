const postgres = require('../../config/postgres');
const { mapPgError } = require('../../utils/validators');

async function listContacts(userId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT u.id AS user_id, u.name, u.email, u.phone, c.created_at
       FROM contacts c
       JOIN users u ON u.id = c.contact_user_id
       WHERE c.user_id = $1
       ORDER BY u.name ASC, u.email ASC`,
      [userId]
    );
    return res.rows;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function findUserByEmail(email) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      'SELECT id, name, email, phone FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function addContact(userId, contactUserId) {
  try {
    const pool = postgres.getPool();
    await pool.query(
      `INSERT INTO contacts (user_id, contact_user_id)
       VALUES ($1, $2)`,
      [userId, contactUserId]
    );
  } catch (error) {
    throw mapPgError(error);
  }
}

async function removeContact(userId, contactUserId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `DELETE FROM contacts
       WHERE user_id = $1 AND contact_user_id = $2
       RETURNING contact_user_id`,
      [userId, contactUserId]
    );
    return res.rows.length > 0;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function listActiveMembers(tripId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT tm.user_id, u.name, u.email, tm.role, tm.status, tm.joined_at
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = $1 AND tm.status = 'ACTIVE'
       ORDER BY CASE WHEN tm.role = 'OWNER' THEN 0 ELSE 1 END, u.name ASC`,
      [tripId]
    );
    return res.rows;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function findMemberRow(tripId, userId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT trip_id, user_id, role, status
       FROM trip_members
       WHERE trip_id = $1 AND user_id = $2`,
      [tripId, userId]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function markMemberLeft(tripId, userId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `UPDATE trip_members
       SET status = 'LEFT', left_at = NOW()
       WHERE trip_id = $1 AND user_id = $2 AND status = 'ACTIVE' AND role <> 'OWNER'
       RETURNING user_id`,
      [tripId, userId]
    );
    return res.rows.length > 0;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function isEmailActiveMember(tripId, email) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT 1
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = $1 AND tm.status = 'ACTIVE' AND LOWER(u.email) = LOWER($2)`,
      [tripId, email]
    );
    return res.rows.length > 0;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function listTripInvitations(tripId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT id, trip_id, email, invited_by, status, expires_at, created_at, responded_at
       FROM invitations
       WHERE trip_id = $1
       ORDER BY created_at DESC`,
      [tripId]
    );
    return res.rows;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function createInvitationWithClient(client, { tripId, email, invitedBy, ttlHours }) {
  const res = await client.query(
    `INSERT INTO invitations (trip_id, email, invited_by, status, expires_at)
     VALUES ($1, $2, $3, 'PENDING', NOW() + ($4 || ' hours')::INTERVAL)
     RETURNING id, trip_id, email, invited_by, status, expires_at, created_at`,
    [tripId, email, invitedBy, String(ttlHours)]
  );
  return res.rows[0];
}

async function cancelInvitation(tripId, invitationId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `UPDATE invitations
       SET status = 'CANCELLED', responded_at = NOW()
       WHERE id = $1 AND trip_id = $2 AND status = 'PENDING'
       RETURNING id`,
      [invitationId, tripId]
    );
    return res.rows.length > 0;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function findInvitationWithTrip(invitationId) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `SELECT i.id, i.trip_id, i.email, i.invited_by, i.status, i.expires_at,
              t.title AS trip_title, t.destination, t.start_date, t.end_date, t.deleted_at
       FROM invitations i
       JOIN trips t ON t.id = i.trip_id
       WHERE i.id = $1`,
      [invitationId]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

module.exports = {
  listContacts,
  findUserByEmail,
  addContact,
  removeContact,
  listActiveMembers,
  findMemberRow,
  markMemberLeft,
  isEmailActiveMember,
  listTripInvitations,
  createInvitationWithClient,
  cancelInvitation,
  findInvitationWithTrip,
};
