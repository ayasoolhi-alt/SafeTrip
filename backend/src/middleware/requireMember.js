const postgres = require('../config/postgres');
const {
  assertUuid,
  formatDateOnly,
} = require('../utils/validators');
const {
  forbiddenError,
  notFoundError,
  unavailableError,
  unauthenticatedError,
} = require('../utils/errors');

function requireMember(requiredRole = null) {
  return async function checkMembership(req, _res, next) {
    try {
      if (!req.user || !req.user.id) {
        return next(unauthenticatedError('Authentification requise.'));
      }

      const tripId = assertUuid(req.params.tripId, 'tripId');

      let result;
      try {
        const pool = postgres.getPool();
        result = await pool.query(
          `SELECT t.id AS trip_id, t.owner_id, t.start_date, t.end_date, t.currency, t.budget_cents, t.deleted_at,
                  tm.role, tm.status
           FROM trips t
           LEFT JOIN trip_members tm
             ON tm.trip_id = t.id AND tm.user_id = $2
           WHERE t.id = $1`,
          [tripId, req.user.id]
        );
      } catch {
        return next(unavailableError('Base PostgreSQL temporairement indisponible.'));
      }

      if (result.rows.length === 0 || result.rows[0].deleted_at !== null) {
        return next(notFoundError('Voyage introuvable.'));
      }

      const row = result.rows[0];
      if (!row.status || row.status !== 'ACTIVE') {
        return next(forbiddenError('Vous n’êtes pas participant actif de ce voyage.'));
      }

      if (requiredRole && row.role !== requiredRole) {
        return next(forbiddenError('Action réservée au propriétaire du voyage.'));
      }

      req.tripMembership = {
        tripId: row.trip_id,
        ownerId: row.owner_id,
        startDate: formatDateOnly(row.start_date),
        endDate: formatDateOnly(row.end_date),
        currency: row.currency,
        budgetCents: row.budget_cents,
        role: row.role,
        status: row.status,
      };

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = requireMember;
