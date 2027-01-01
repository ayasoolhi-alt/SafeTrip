const crypto = require('node:crypto');
const path = require('node:path');
const bcrypt = require(path.resolve(__dirname, '../backend/node_modules/bcrypt'));
const env = require(path.resolve(__dirname, '../backend/src/config/env'));
const postgres = require(path.resolve(__dirname, '../backend/src/config/postgres'));
const mongodb = require(path.resolve(__dirname, '../backend/src/config/mongodb'));
const redis = require(path.resolve(__dirname, '../backend/src/config/redis'));

async function createFixtures() {
  const pool = await postgres.connect();
  const mongoDb = await mongodb.connect();
  const redisClient = await redis.connect();

  const demoPassword = crypto.randomBytes(12).toString('base64url');
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  const client = await pool.connect();
  let tripId;
  const users = {};

  try {
    await client.query('BEGIN');

    for (const [key, name, email] of [
      ['inas', 'Inas Demo', 'inas.demo@safetrip.local'],
      ['aya', 'Aya Demo', 'aya.demo@safetrip.local'],
      ['malak', 'Malak Demo', 'malak.demo@safetrip.local'],
    ]) {
      const res = await client.query(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name, email`,
        [name, email, passwordHash]
      );
      users[key] = res.rows[0];
    }

    const existingTrip = await client.query(
      `SELECT id FROM trips WHERE owner_id = $1 AND title = 'Séjour Atlas (Fixture)' AND deleted_at IS NULL LIMIT 1`,
      [users.inas.id]
    );

    if (existingTrip.rows.length > 0) {
      tripId = existingTrip.rows[0].id;
    } else {
      const tripRes = await client.query(
        `INSERT INTO trips (owner_id, title, destination, start_date, end_date, budget_cents, currency, description)
         VALUES ($1, 'Séjour Atlas (Fixture)', 'Marrakech', '2027-05-01', '2027-05-05', 300000, 'MAD', 'Voyage fixture Phase 0')
         RETURNING id`,
        [users.inas.id]
      );
      tripId = tripRes.rows[0].id;
    }

    await client.query(
      `INSERT INTO trip_members (trip_id, user_id, role, status)
       VALUES ($1, $2, 'OWNER', 'ACTIVE'),
              ($1, $3, 'MEMBER', 'ACTIVE'),
              ($1, $4, 'MEMBER', 'ACTIVE')
       ON CONFLICT (trip_id, user_id) DO UPDATE SET status = 'ACTIVE'`,
      [tripId, users.inas.id, users.aya.id, users.malak.id]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  await mongoDb.collection('trip_details').updateOne(
    { tripId },
    {
      $setOnInsert: {
        tripId,
        tags: ['montagne', 'groupe'],
        practicalInfo: { transport: 'Train + minibus', hebergement: 'Riad médina' },
        checklist: [{ label: 'Réserver billets', done: true }],
      },
    },
    { upsert: true }
  );

  const tokens = {};
  for (const [key, user] of Object.entries(users)) {
    const token = crypto.randomBytes(24).toString('base64url');
    await redisClient.set(`sess:${token}`, user.id, 'EX', env.session.ttlSeconds);
    tokens[key] = token;
  }

  return { tripId, users, sessionCount: Object.keys(tokens).length };
}

if (require.main === module) {
  createFixtures()
    .then((res) => {
      console.log('Fixtures créées dans les trois bases :', {
        tripId: res.tripId,
        users: Object.values(res.users).map((u) => u.email),
        sessionsCreated: res.sessionCount,
      });
    })
    .catch((error) => {
      console.error('Échec create-fixture :', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await Promise.allSettled([postgres.close(), mongodb.close(), redis.close()]);
    });
}

module.exports = { createFixtures };
