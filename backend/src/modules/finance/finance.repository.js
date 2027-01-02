const crypto = require('node:crypto');
const postgres = require('../../config/postgres');
const { mapPgError } = require('../../utils/validators');
const { validationError, forbiddenError, notFoundError, conflictError } = require('../../utils/errors');

async function listExpenses(tripId, { category, limit, offset }) {
  const conditions = ['e.trip_id = $1', 'e.deleted_at IS NULL'];
  const params = [tripId];

  if (category) {
    params.push(category);
    conditions.push(`LOWER(e.category) = LOWER($${params.length})`);
  }

  const whereClause = conditions.join(' AND ');

  try {
    const pool = postgres.getPool();
    const countRes = await pool.query(
      `SELECT COUNT(*)::INTEGER AS total
       FROM expenses e
       WHERE ${whereClause}`,
      params
    );

    const limitParamIndex = params.length + 1;
    const offsetParamIndex = params.length + 2;
    const rowsRes = await pool.query(
      `SELECT e.id, e.trip_id, e.paid_by, payer.name AS paid_by_name,
              e.created_by, creator.name AS created_by_name,
              e.label, e.category, e.amount_cents, e.expense_date, e.created_at
       FROM expenses e
       JOIN users payer ON payer.id = e.paid_by
       JOIN users creator ON creator.id = e.created_by
       WHERE ${whereClause}
       ORDER BY e.expense_date DESC, e.created_at DESC, e.id DESC
       LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}`,
      [...params, limit, offset]
    );

    return {
      total: countRes.rows[0].total,
      rows: rowsRes.rows,
    };
  } catch (error) {
    throw mapPgError(error);
  }
}

async function fetchExpenseWithShares(db, tripId, expenseId) {
  const expRes = await db.query(
    `SELECT e.id, e.trip_id, e.paid_by, payer.name AS paid_by_name,
            e.created_by, creator.name AS created_by_name,
            e.label, e.category, e.amount_cents, e.expense_date, e.created_at
     FROM expenses e
     JOIN users payer ON payer.id = e.paid_by
     JOIN users creator ON creator.id = e.created_by
     WHERE e.id = $1 AND e.trip_id = $2 AND e.deleted_at IS NULL`,
    [expenseId, tripId]
  );

  if (expRes.rows.length === 0) {
    return null;
  }

  const sharesRes = await db.query(
    `SELECT es.user_id, u.name, es.share_cents
     FROM expense_shares es
     JOIN users u ON u.id = es.user_id
     WHERE es.expense_id = $1
     ORDER BY es.user_id ASC`,
    [expenseId]
  );

  return {
    ...expRes.rows[0],
    shares: sharesRes.rows,
  };
}

async function findActiveExpenseById(tripId, expenseId) {
  try {
    const pool = postgres.getPool();
    return await fetchExpenseWithShares(pool, tripId, expenseId);
  } catch (error) {
    throw mapPgError(error);
  }
}

async function insertSharesForExpense(client, expenseId, shares) {
  const userIds = shares.map((s) => s.userId);
  const shareCentsList = shares.map((s) => s.shareCents);

  await client.query(
    `INSERT INTO expense_shares (expense_id, user_id, share_cents)
     SELECT $1, u.user_id, u.share_cents
     FROM UNNEST($2::uuid[], $3::integer[]) AS u(user_id, share_cents)`,
    [expenseId, userIds, shareCentsList]
  );
}

async function getLockedActiveMemberIds(client, tripId) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext('finance'))`,
    [tripId]
  );

  const membersRes = await client.query(
    `SELECT user_id
     FROM trip_members
     WHERE trip_id = $1 AND status = 'ACTIVE'
     ORDER BY user_id ASC
     FOR UPDATE`,
    [tripId]
  );

  return membersRes.rows.map((row) => row.user_id);
}

async function createExpenseWithShares(
  { tripId, actorUserId, label, category, amountCents, paidBy, date },
  resolveSplitFn
) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const sortedActiveMemberIds = await getLockedActiveMemberIds(client, tripId);
    if (!sortedActiveMemberIds.includes(paidBy)) {
      throw validationError('Le payeur (paidBy) doit être participant actif du voyage.');
    }

    const { shares } = resolveSplitFn(sortedActiveMemberIds);

    const expRes = await client.query(
      `INSERT INTO expenses (trip_id, paid_by, created_by, label, category, amount_cents, expense_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [tripId, paidBy, actorUserId, label, category, amountCents, date]
    );

    const expenseId = expRes.rows[0].id;
    await insertSharesForExpense(client, expenseId, shares);

    const created = await fetchExpenseWithShares(client, tripId, expenseId);
    await client.query('COMMIT');
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.isAppError) {
      throw error;
    }
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function updateExpenseWithShares(
  { tripId, expenseId, actorUserId, isOwner },
  prepareUpdateFn
) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const sortedActiveMemberIds = await getLockedActiveMemberIds(client, tripId);

    const existingRes = await client.query(
      `SELECT id, created_by
       FROM expenses
       WHERE id = $1 AND trip_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [expenseId, tripId]
    );

    if (existingRes.rows.length === 0) {
      throw notFoundError('Dépense introuvable.');
    }

    const existing = existingRes.rows[0];
    if (existing.created_by !== actorUserId && !isOwner) {
      throw forbiddenError('Seul le créateur de la dépense ou le propriétaire du voyage peut la modifier.');
    }

    const { label, category, amountCents, paidBy, date, shares } = prepareUpdateFn(sortedActiveMemberIds);

    await client.query(
      `UPDATE expenses
       SET paid_by = $1,
           label = $2,
           category = $3,
           amount_cents = $4,
           expense_date = $5
       WHERE id = $6 AND trip_id = $7 AND deleted_at IS NULL`,
      [paidBy, label, category, amountCents, date, expenseId, tripId]
    );

    await client.query('DELETE FROM expense_shares WHERE expense_id = $1', [expenseId]);
    await insertSharesForExpense(client, expenseId, shares);

    const updated = await fetchExpenseWithShares(client, tripId, expenseId);
    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.isAppError) {
      throw error;
    }
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function softDeleteExpense({ tripId, expenseId, actorUserId, isOwner }) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1), hashtext('finance'))`,
      [tripId]
    );

    const existingRes = await client.query(
      `SELECT id, created_by
       FROM expenses
       WHERE id = $1 AND trip_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [expenseId, tripId]
    );

    if (existingRes.rows.length === 0) {
      throw notFoundError('Dépense introuvable.');
    }

    const existing = existingRes.rows[0];
    if (existing.created_by !== actorUserId && !isOwner) {
      throw forbiddenError('Seul le créateur de la dépense ou le propriétaire du voyage peut la supprimer.');
    }

    await client.query(
      `UPDATE expenses
       SET deleted_at = NOW()
       WHERE id = $1 AND trip_id = $2 AND deleted_at IS NULL`,
      [expenseId, tripId]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.isAppError) {
      throw error;
    }
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function computeBalancesWithDb(db, tripId) {
  const balancesRes = await db.query(
    `WITH paid_totals AS (
       SELECT e.paid_by AS user_id,
              COALESCE(SUM(e.amount_cents), 0)::BIGINT AS paid_cents
       FROM expenses e
       WHERE e.trip_id = $1 AND e.deleted_at IS NULL
       GROUP BY e.paid_by
     ),
     share_totals AS (
       SELECT es.user_id,
              COALESCE(SUM(es.share_cents), 0)::BIGINT AS share_cents
       FROM expense_shares es
       JOIN expenses e ON e.id = es.expense_id
       WHERE e.trip_id = $1 AND e.deleted_at IS NULL
       GROUP BY es.user_id
     ),
     sent_payment_totals AS (
       SELECT p.from_user AS user_id,
              COALESCE(SUM(p.amount_cents), 0)::BIGINT AS sent_payments_cents
       FROM payments p
       WHERE p.trip_id = $1 AND p.cancelled_at IS NULL
       GROUP BY p.from_user
     ),
     received_payment_totals AS (
       SELECT p.to_user AS user_id,
              COALESCE(SUM(p.amount_cents), 0)::BIGINT AS received_payments_cents
       FROM payments p
       WHERE p.trip_id = $1 AND p.cancelled_at IS NULL
       GROUP BY p.to_user
     ),
     relevant_users AS (
       SELECT tm.user_id, tm.role, tm.status
       FROM trip_members tm
       WHERE tm.trip_id = $1 AND tm.status = 'ACTIVE'
       UNION
       SELECT tm.user_id, tm.role, tm.status
       FROM trip_members tm
       WHERE tm.trip_id = $1
         AND (
           EXISTS (SELECT 1 FROM paid_totals pt WHERE pt.user_id = tm.user_id)
           OR EXISTS (SELECT 1 FROM share_totals st WHERE st.user_id = tm.user_id)
           OR EXISTS (SELECT 1 FROM sent_payment_totals sp WHERE sp.user_id = tm.user_id)
           OR EXISTS (SELECT 1 FROM received_payment_totals rp WHERE rp.user_id = tm.user_id)
         )
     )
     SELECT ru.user_id, u.name, ru.role, ru.status,
            COALESCE(pt.paid_cents, 0)::BIGINT AS paid_cents,
            COALESCE(st.share_cents, 0)::BIGINT AS share_cents,
            COALESCE(sp.sent_payments_cents, 0)::BIGINT AS sent_payments_cents,
            COALESCE(rp.received_payments_cents, 0)::BIGINT AS received_payments_cents
     FROM relevant_users ru
     JOIN users u ON u.id = ru.user_id
     LEFT JOIN paid_totals pt ON pt.user_id = ru.user_id
     LEFT JOIN share_totals st ON st.user_id = ru.user_id
     LEFT JOIN sent_payment_totals sp ON sp.user_id = ru.user_id
     LEFT JOIN received_payment_totals rp ON rp.user_id = ru.user_id
     ORDER BY u.name ASC, ru.user_id ASC`,
    [tripId]
  );

  return balancesRes.rows.map((row) => {
    const paidCents = Number(row.paid_cents);
    const shareCents = Number(row.share_cents);
    const sentPaymentsCents = Number(row.sent_payments_cents);
    const receivedPaymentsCents = Number(row.received_payments_cents);
    const netCents = paidCents - shareCents + sentPaymentsCents - receivedPaymentsCents;
    return {
      userId: row.user_id,
      name: row.name,
      role: row.role,
      status: row.status,
      paidCents,
      shareCents,
      sentPaymentsCents,
      receivedPaymentsCents,
      netCents,
    };
  });
}

async function computeTripFinanceAggregates(tripId) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const totalRes = await client.query(
      `SELECT COALESCE(SUM(amount_cents), 0)::BIGINT AS spent_cents,
              COUNT(*)::INTEGER AS expense_count
       FROM expenses
       WHERE trip_id = $1 AND deleted_at IS NULL`,
      [tripId]
    );

    const byCategoryRes = await client.query(
      `SELECT category,
              COALESCE(SUM(amount_cents), 0)::BIGINT AS total_cents,
              COUNT(*)::INTEGER AS count
       FROM expenses
       WHERE trip_id = $1 AND deleted_at IS NULL
       GROUP BY category
       ORDER BY total_cents DESC, category ASC`,
      [tripId]
    );

    const balances = await computeBalancesWithDb(client, tripId);

    await client.query('COMMIT');

    return {
      spentCents: Number(totalRes.rows[0].spent_cents),
      expenseCount: totalRes.rows[0].expense_count,
      byCategory: byCategoryRes.rows.map((row) => ({
        category: row.category,
        totalCents: Number(row.total_cents),
        count: row.count,
      })),
      balances,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function listPayments(tripId, { limit, offset }) {
  try {
    const pool = postgres.getPool();
    const countRes = await pool.query(
      `SELECT COUNT(*)::INTEGER AS total
       FROM payments p
       WHERE p.trip_id = $1 AND p.cancelled_at IS NULL`,
      [tripId]
    );

    const rowsRes = await pool.query(
      `SELECT p.id, p.trip_id, p.from_user, fu.name AS from_user_name,
              p.to_user, tu.name AS to_user_name,
              p.amount_cents, p.type, p.note, p.created_at, p.cancelled_at
       FROM payments p
       JOIN users fu ON fu.id = p.from_user
       JOIN users tu ON tu.id = p.to_user
       WHERE p.trip_id = $1 AND p.cancelled_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $2 OFFSET $3`,
      [tripId, limit, offset]
    );

    return {
      total: countRes.rows[0].total,
      rows: rowsRes.rows,
    };
  } catch (error) {
    throw mapPgError(error);
  }
}

async function createPaymentWithOutbox({
  tripId,
  actorUserId,
  fromUserId,
  toUserId,
  amountCents,
  type,
  note,
}) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const sortedActiveMemberIds = await getLockedActiveMemberIds(client, tripId);
    if (!sortedActiveMemberIds.includes(fromUserId)) {
      throw validationError('L’émetteur du paiement doit être participant actif du voyage.');
    }
    if (!sortedActiveMemberIds.includes(toUserId)) {
      throw validationError('Le destinataire (toUserId) doit être participant actif du voyage.');
    }
    if (fromUserId === toUserId) {
      throw validationError('L’émetteur et le destinataire du paiement doivent être différents.');
    }

    if (type === 'REIMBURSEMENT') {
      const balances = await computeBalancesWithDb(client, tripId);
      const fromBal = balances.find((b) => b.userId === fromUserId);
      const toBal = balances.find((b) => b.userId === toUserId);

      const senderDebtCents = Math.max(0, -(fromBal ? fromBal.netCents : 0));
      const recipientCreditCents = Math.max(0, toBal ? toBal.netCents : 0);
      const maxReimbursableCents = Math.min(senderDebtCents, recipientCreditCents);

      if (amountCents > maxReimbursableCents) {
        throw conflictError(
          `Le remboursement (${amountCents} centimes) dépasse la dette restante disponible (${maxReimbursableCents} centimes).`
        );
      }
    }

    const insertRes = await client.query(
      `INSERT INTO payments (trip_id, from_user, to_user, amount_cents, type, note)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, trip_id, from_user, to_user, amount_cents, type, note, created_at, cancelled_at`,
      [tripId, fromUserId, toUserId, amountCents, type, note]
    );

    const paymentId = insertRes.rows[0].id;
    const enrichedRes = await client.query(
      `SELECT p.id, p.trip_id, p.from_user, fu.name AS from_user_name,
              p.to_user, tu.name AS to_user_name,
              p.amount_cents, p.type, p.note, p.created_at, p.cancelled_at
       FROM payments p
       JOIN users fu ON fu.id = p.from_user
       JOIN users tu ON tu.id = p.to_user
       WHERE p.id = $1`,
      [paymentId]
    );
    const payment = enrichedRes.rows[0];
    const createdAtIso = payment.created_at instanceof Date
      ? payment.created_at.toISOString()
      : String(payment.created_at);

    const event = {
      eventId: crypto.randomUUID(),
      tripId,
      actorId: actorUserId,
      action: 'PAYMENT_CREATED',
      entity: 'payment',
      snapshot: {
        paymentId: payment.id,
        tripId: payment.trip_id,
        fromUserId: payment.from_user,
        fromUserName: payment.from_user_name,
        toUserId: payment.to_user,
        toUserName: payment.to_user_name,
        amountCents: payment.amount_cents,
        type: payment.type,
        note: payment.note,
        createdAt: createdAtIso,
      },
      at: createdAtIso,
    };

    const outboxRes = await client.query(
      `INSERT INTO finance_outbox (event)
       VALUES ($1::jsonb)
       RETURNING id`,
      [JSON.stringify(event)]
    );

    await client.query('COMMIT');
    return {
      payment,
      outboxId: outboxRes.rows[0].id,
      event,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.isAppError) {
      throw error;
    }
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

async function cancelPaymentWithOutbox({ tripId, paymentId, actorUserId, isOwner }) {
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1), hashtext('finance'))`,
      [tripId]
    );

    const existingRes = await client.query(
      `SELECT id, from_user, to_user, amount_cents, type, note
       FROM payments
       WHERE id = $1 AND trip_id = $2 AND cancelled_at IS NULL
       FOR UPDATE`,
      [paymentId, tripId]
    );

    if (existingRes.rows.length === 0) {
      throw notFoundError('Paiement introuvable.');
    }

    const existing = existingRes.rows[0];
    if (existing.from_user !== actorUserId && !isOwner) {
      throw forbiddenError('Seul l’émetteur du paiement ou le propriétaire du voyage peut l’annuler.');
    }

    const updRes = await client.query(
      `UPDATE payments
       SET cancelled_at = NOW()
       WHERE id = $1 AND trip_id = $2 AND cancelled_at IS NULL
       RETURNING id, trip_id, from_user, to_user, amount_cents, type, note, created_at, cancelled_at`,
      [paymentId, tripId]
    );

    const cancelled = updRes.rows[0];
    const cancelledAtIso = cancelled.cancelled_at instanceof Date
      ? cancelled.cancelled_at.toISOString()
      : String(cancelled.cancelled_at);

    const namesRes = await client.query(
      `SELECT fu.name AS from_user_name, tu.name AS to_user_name
       FROM users fu, users tu
       WHERE fu.id = $1 AND tu.id = $2`,
      [cancelled.from_user, cancelled.to_user]
    );
    const names = namesRes.rows[0] || {};

    const event = {
      eventId: crypto.randomUUID(),
      tripId,
      actorId: actorUserId,
      action: 'PAYMENT_CANCELLED',
      entity: 'payment',
      snapshot: {
        paymentId: cancelled.id,
        tripId: cancelled.trip_id,
        fromUserId: cancelled.from_user,
        fromUserName: names.from_user_name || '',
        toUserId: cancelled.to_user,
        toUserName: names.to_user_name || '',
        amountCents: cancelled.amount_cents,
        type: cancelled.type,
        note: cancelled.note,
        cancelledAt: cancelledAtIso,
      },
      at: cancelledAtIso,
    };

    const outboxRes = await client.query(
      `INSERT INTO finance_outbox (event)
       VALUES ($1::jsonb)
       RETURNING id`,
      [JSON.stringify(event)]
    );

    await client.query('COMMIT');
    return {
      payment: cancelled,
      outboxId: outboxRes.rows[0].id,
      event,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.isAppError) {
      throw error;
    }
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

module.exports = {
  listExpenses,
  findActiveExpenseById,
  createExpenseWithShares,
  updateExpenseWithShares,
  softDeleteExpense,
  computeTripFinanceAggregates,
  listPayments,
  createPaymentWithOutbox,
  cancelPaymentWithOutbox,
};
