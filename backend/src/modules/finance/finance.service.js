const financeRepository = require('./finance.repository');
const { resolveSplitShares } = require('./split.service');
const { getCachedJson, setCachedJson, invalidateCacheKeys } = require('../../utils/cache');
const {
  assertUuid,
  assertNonEmptyString,
  assertOptionalString,
  assertIsoDate,
  assertIntInRange,
  parsePagination,
  formatDateOnly,
} = require('../../utils/validators');
const { validationError, notFoundError } = require('../../utils/errors');

const BALANCES_CACHE_TTL_SECONDS = 120;

function balancesCacheKey(tripId) {
  return `cache:balances:${tripId}`;
}

function toExpenseDto(row) {
  const dto = {
    id: row.id,
    tripId: row.trip_id,
    label: row.label,
    category: row.category,
    amountCents: row.amount_cents,
    paidBy: row.paid_by,
    paidByName: row.paid_by_name,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    date: formatDateOnly(row.expense_date),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };

  if (Array.isArray(row.shares)) {
    dto.shares = row.shares.map((share) => ({
      userId: share.user_id,
      name: share.name,
      shareCents: share.share_cents,
    }));
  }

  return dto;
}

function validateExpensePayload(payload = {}) {
  const label = assertNonEmptyString(payload.label, 'label', 200);
  const category = assertNonEmptyString(payload.category, 'category', 60);
  const amountCents = assertIntInRange(payload.amountCents, 'amountCents', 1, 2147483647);
  const paidBy = assertUuid(payload.paidBy, 'paidBy');
  const rawDate = payload.date !== undefined ? payload.date : payload.expenseDate;
  const date = assertIsoDate(rawDate, 'date');

  return {
    label,
    category,
    amountCents,
    paidBy,
    date,
    splitType: payload.splitType,
    shares: payload.shares,
  };
}

async function listExpenses(tripId, query = {}) {
  const category = assertOptionalString(query.category, 'category', 60);
  const { page, limit, offset } = parsePagination(query);

  const { total, rows } = await financeRepository.listExpenses(tripId, {
    category: category || null,
    limit,
    offset,
  });

  return {
    data: rows.map(toExpenseDto),
    page,
    total,
  };
}

async function getExpenseDetail(tripId, rawExpenseId) {
  const expenseId = assertUuid(rawExpenseId, 'expenseId');
  const row = await financeRepository.findActiveExpenseById(tripId, expenseId);
  if (!row) {
    throw notFoundError('Dépense introuvable.');
  }
  return toExpenseDto(row);
}

async function createExpense(tripMembership, actorUserId, payload) {
  const validated = validateExpensePayload(payload);

  const created = await financeRepository.createExpenseWithShares(
    {
      tripId: tripMembership.tripId,
      actorUserId,
      label: validated.label,
      category: validated.category,
      amountCents: validated.amountCents,
      paidBy: validated.paidBy,
      date: validated.date,
    },
    (sortedActiveMemberIds) =>
      resolveSplitShares({
        amountCents: validated.amountCents,
        splitType: validated.splitType,
        shares: validated.shares,
        sortedActiveMemberIds,
      })
  );

  await invalidateCacheKeys(balancesCacheKey(tripMembership.tripId));
  return toExpenseDto(created);
}

async function updateExpense(tripMembership, actorUserId, rawExpenseId, payload) {
  const expenseId = assertUuid(rawExpenseId, 'expenseId');

  const updated = await financeRepository.updateExpenseWithShares(
    {
      tripId: tripMembership.tripId,
      expenseId,
      actorUserId,
      isOwner: tripMembership.role === 'OWNER',
    },
    (sortedActiveMemberIds) => {
      const validated = validateExpensePayload(payload);
      if (!sortedActiveMemberIds.includes(validated.paidBy)) {
        throw validationError('Le payeur (paidBy) doit être participant actif du voyage.');
      }

      const { shares } = resolveSplitShares({
        amountCents: validated.amountCents,
        splitType: validated.splitType,
        shares: validated.shares,
        sortedActiveMemberIds,
      });

      return { ...validated, shares };
    }
  );

  await invalidateCacheKeys(balancesCacheKey(tripMembership.tripId));
  return toExpenseDto(updated);
}

async function deleteExpense(tripMembership, actorUserId, rawExpenseId) {
  const expenseId = assertUuid(rawExpenseId, 'expenseId');

  await financeRepository.softDeleteExpense({
    tripId: tripMembership.tripId,
    expenseId,
    actorUserId,
    isOwner: tripMembership.role === 'OWNER',
  });

  await invalidateCacheKeys(balancesCacheKey(tripMembership.tripId));
}

async function getOrComputeTripAggregates(tripId) {
  const key = balancesCacheKey(tripId);
  const cached = await getCachedJson(key);
  if (
    cached &&
    typeof cached === 'object' &&
    typeof cached.spentCents === 'number' &&
    Array.isArray(cached.byCategory) &&
    Array.isArray(cached.balances)
  ) {
    return cached;
  }

  const aggregates = await financeRepository.computeTripFinanceAggregates(tripId);
  await setCachedJson(key, aggregates, BALANCES_CACHE_TTL_SECONDS);
  return aggregates;
}

async function getTripSummary(tripMembership) {
  const aggregates = await getOrComputeTripAggregates(tripMembership.tripId);
  return {
    tripId: tripMembership.tripId,
    currency: tripMembership.currency,
    budgetCents: tripMembership.budgetCents,
    spentCents: aggregates.spentCents,
    remainingCents: tripMembership.budgetCents - aggregates.spentCents,
    expenseCount: aggregates.expenseCount,
    byCategory: aggregates.byCategory,
  };
}

async function getTripBalances(tripMembership) {
  const aggregates = await getOrComputeTripAggregates(tripMembership.tripId);
  return aggregates.balances;
}

module.exports = {
  BALANCES_CACHE_TTL_SECONDS,
  balancesCacheKey,
  listExpenses,
  getExpenseDetail,
  createExpense,
  updateExpense,
  deleteExpense,
  getTripSummary,
  getTripBalances,
};
