const env = require('../config/env');
const postgres = require('../config/postgres');
const { getReadyRedisClient } = require('../utils/cache');
const { parseCookies } = require('../utils/cookies');
const { unauthenticatedError, unavailableError } = require('../utils/errors');

async function requireAuth(req, _res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[env.session.cookieName];

    if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
      return next(unauthenticatedError('Authentification requise.'));
    }

    let userId;
    try {
      const redisClient = await getReadyRedisClient();
      const sessionKey = `sess:${token}`;
      userId = await redisClient.get(sessionKey);
      if (userId) {
        await redisClient.expire(sessionKey, env.session.ttlSeconds);
      }
    } catch {
      return next(unavailableError('Service de session Redis indisponible.'));
    }

    if (!userId) {
      return next(unauthenticatedError('Session invalide ou expirée.'));
    }

    let userResult;
    try {
      const pool = postgres.getPool();
      userResult = await pool.query(
        'SELECT id, name, email, phone FROM users WHERE id = $1',
        [userId]
      );
    } catch {
      return next(unavailableError('Base PostgreSQL temporairement indisponible.'));
    }

    if (userResult.rows.length === 0) {
      return next(unauthenticatedError('Compte utilisateur introuvable.'));
    }

    req.user = userResult.rows[0];
    req.sessionToken = token;
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = requireAuth;
