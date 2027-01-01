const postgres = require('../../config/postgres');
const { mapPgError } = require('../../utils/validators');

async function findUserByEmail(email) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      'SELECT id, name, email, password_hash, phone FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function findUserById(id) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      'SELECT id, name, email, phone FROM users WHERE id = $1',
      [id]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

async function createUser({ name, email, passwordHash }) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, phone`,
      [name, email, passwordHash]
    );
    return res.rows[0];
  } catch (error) {
    throw mapPgError(error);
  }
}

async function updateUserProfile(id, { name, phone }) {
  try {
    const pool = postgres.getPool();
    const res = await pool.query(
      `UPDATE users
       SET name = $2, phone = $3
       WHERE id = $1
       RETURNING id, name, email, phone`,
      [id, name, phone]
    );
    return res.rows[0] || null;
  } catch (error) {
    throw mapPgError(error);
  }
}

module.exports = {
  findUserByEmail,
  findUserById,
  createUser,
  updateUserProfile,
};
