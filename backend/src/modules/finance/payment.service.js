const crypto = require('node:crypto');
const financeRepository = require('./finance.repository');
const journalService = require('./journal.service');
const { balancesCacheKey } = require('./finance.service');
const { getReadyRedisClient, invalidateCacheKeys } = require('../../utils/cache');
const {
  assertUuid,
  assertOptionalString,
  assertIntInRange,
  parsePagination,
} = require('../../utils/validators');
const {
  validationError,
  forbiddenError,
  conflictError,
  unavailableError,
} = require('../../utils/errors');

const IDEMPOTENCY_TTL_SECONDS = 600;
const PAYMENT_TYPES = new Set(['PAYMENT', 'REIMBURSEMENT']);
const IDEMPOTENCY_POLL_INTERVAL_MS = 50;
const IDEMPOTENCY_MAX_WAIT_ATTEMPTS = 30;

function idempotencyRedisKey(userId, key) {
  return `idem:${userId}:${key}`;
}

function assertIdempotencyKey(rawKey) {
  if (typeof rawKey !== 'string') {
    throw validationError('L’en-tête Idempotency-Key est requis pour enregistrer un paiement.');
  }
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.length > 128 || /[\s\r\n]/.test(trimmed)) {
    throw validationError('L’en-tête Idempotency-Key doit contenir entre 1 et 128 caractères sans espaces.');
  }
  return trimmed;
}

function toPaymentDto(row) {
  return {
    id: row.id,
    tripId: row.trip_id,
    fromUserId: row.from_user,
    fromUserName: row.from_user_name,
    toUserId: row.to_user,
    toUserName: row.to_user_name,
    amountCents: row.amount_cents,
    type: row.type,
    note: row.note ?? '',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    cancelledAt: row.cancelled_at
      ? (row.cancelled_at instanceof Date ? row.cancelled_at.toISOString() : row.cancelled_at)
      : null,
  };
}

function validatePaymentPayload(tripMembership, actorUserId, payload = {}) {
  let fromUserId = actorUserId;
  if (payload.fromUserId !== undefined && payload.fromUserId !== null && String(payload.fromUserId).trim() !== '') {
    fromUserId = assertUuid(payload.fromUserId, 'fromUserId');
    if (fromUserId !== actorUserId && tripMembership.role !== 'OWNER') {
      throw forbiddenError('Seul le propriétaire du voyage peut enregistrer un paiement au nom d’un autre participant.');
    }
  }

  const rawToUserId = payload.toUserId !== undefined ? payload.toUserId : payload.toUser;
  const toUserId = assertUuid(rawToUserId, 'toUserId');

  if (fromUserId === toUserId) {
    throw validationError('L’émetteur et le destinataire du paiement doivent être différents.');
  }

  const amountCents = assertIntInRange(payload.amountCents, 'amountCents', 1, 2147483647);

  if (typeof payload.type !== 'string' || !PAYMENT_TYPES.has(payload.type.trim().toUpperCase())) {
    throw validationError('Le champ type doit valoir PAYMENT ou REIMBURSEMENT.');
  }
  const type = payload.type.trim().toUpperCase();
  const note = assertOptionalString(payload.note, 'note', 500);

  return {
    fromUserId,
    toUserId,
    amountCents,
    type,
    note,
  };
}

function hashPaymentRequest({ tripId, fromUserId, toUserId, amountCents, type, note }) {
  const canonical = JSON.stringify({
    tripId,
    fromUserId,
    toUserId,
    amountCents,
    type,
    note,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requireRedisForIdempotency() {
  try {
    return await getReadyRedisClient();
  } catch {
    throw unavailableError('Service Redis indisponible pour garantir l’idempotence du paiement.');
  }
}

async function releasePendingReservation(redisClient, redisKey, pendingToken) {
  try {
    const currentRaw = await redisClient.get(redisKey);
    if (!currentRaw) {
      return;
    }
    const parsed = JSON.parse(currentRaw);
    if (parsed.state === 'PENDING' && parsed.token === pendingToken) {
      await redisClient.del(redisKey);
    }
  } catch (error) {
    console.warn(`Libération clé d’idempotence Redis ignorée (${redisKey}) :`, error.message);
  }
}

async function acquireOrReplayIdempotency(redisKey, payloadHash) {
  const pendingToken = crypto.randomUUID();
  const pendingRecord = JSON.stringify({
    state: 'PENDING',
    token: pendingToken,
    payloadHash,
  });

  for (let attempt = 0; attempt <= IDEMPOTENCY_MAX_WAIT_ATTEMPTS; attempt += 1) {
    let redisClient;
    let setResult;
    try {
      redisClient = await requireRedisForIdempotency();
      setResult = await redisClient.set(redisKey, pendingRecord, 'EX', IDEMPOTENCY_TTL_SECONDS, 'NX');
    } catch (error) {
      if (error.isAppError) {
        throw error;
      }
      throw unavailableError('Service Redis indisponible pour garantir l’idempotence du paiement.');
    }

    if (setResult === 'OK') {
      return { acquired: true, redisClient, pendingToken };
    }

    let existingRaw;
    try {
      existingRaw = await redisClient.get(redisKey);
    } catch {
      throw unavailableError('Service Redis indisponible pour vérifier l’idempotence du paiement.');
    }

    if (!existingRaw) {
      continue;
    }

    const existing = JSON.parse(existingRaw);
    if (existing.payloadHash !== payloadHash) {
      throw conflictError('Cette clé d’idempotence a déjà été utilisée avec des paramètres différents.');
    }

    if (existing.state === 'DONE' && existing.data) {
      return { acquired: false, data: existing.data };
    }

    if (attempt < IDEMPOTENCY_MAX_WAIT_ATTEMPTS) {
      await sleep(IDEMPOTENCY_POLL_INTERVAL_MS);
    }
  }

  throw conflictError('Une requête identique avec cette clé d’idempotence est déjà en cours de traitement.');
}

async function listPayments(tripId, query = {}) {
  const { page, limit, offset } = parsePagination(query);
  const { total, rows } = await financeRepository.listPayments(tripId, { limit, offset });
  return {
    data: rows.map(toPaymentDto),
    page,
    total,
  };
}

async function createPayment(tripMembership, actorUserId, idempotencyHeader, payload) {
  const idempotencyKey = assertIdempotencyKey(idempotencyHeader);
  const validated = validatePaymentPayload(tripMembership, actorUserId, payload);
  const payloadHash = hashPaymentRequest({
    tripId: tripMembership.tripId,
    ...validated,
  });

  const redisKey = idempotencyRedisKey(actorUserId, idempotencyKey);
  const reservation = await acquireOrReplayIdempotency(redisKey, payloadHash);

  if (!reservation.acquired) {
    return reservation.data;
  }

  let committed;
  try {
    committed = await financeRepository.createPaymentWithOutbox({
      tripId: tripMembership.tripId,
      actorUserId,
      fromUserId: validated.fromUserId,
      toUserId: validated.toUserId,
      amountCents: validated.amountCents,
      type: validated.type,
      note: validated.note,
    });
  } catch (error) {
    await releasePendingReservation(reservation.redisClient, redisKey, reservation.pendingToken);
    throw error;
  }

  const paymentDto = toPaymentDto(committed.payment);

  // Enregistrement de la réponse en Redis juste après COMMIT PostgreSQL
  try {
    await reservation.redisClient.set(
      redisKey,
      JSON.stringify({
        state: 'DONE',
        payloadHash,
        data: paymentDto,
      }),
      'EX',
      IDEMPOTENCY_TTL_SECONDS
    );
  } catch (error) {
    console.warn(`Sauvegarde finale idempotence Redis ignorée (${redisKey}) :`, error.message);
  }

  await invalidateCacheKeys(balancesCacheKey(tripMembership.tripId));
  await journalService.publishOutboxEvent(committed.outboxId, committed.event);

  return paymentDto;
}

async function cancelPayment(tripMembership, actorUserId, rawPaymentId) {
  const paymentId = assertUuid(rawPaymentId, 'paymentId');

  const committed = await financeRepository.cancelPaymentWithOutbox({
    tripId: tripMembership.tripId,
    paymentId,
    actorUserId,
    isOwner: tripMembership.role === 'OWNER',
  });

  await invalidateCacheKeys(balancesCacheKey(tripMembership.tripId));
  await journalService.publishOutboxEvent(committed.outboxId, committed.event);
}

module.exports = {
  IDEMPOTENCY_TTL_SECONDS,
  idempotencyRedisKey,
  listPayments,
  createPayment,
  cancelPayment,
};
