const tripsRepository = require('./trips.repository');
const { getCachedJson, setCachedJson, invalidateCacheKeys } = require('../../utils/cache');
const {
  assertNonEmptyString,
  assertOptionalString,
  assertIsoDate,
  assertIntInRange,
  parsePagination,
  formatDateOnly,
} = require('../../utils/validators');
const { validationError, notFoundError } = require('../../utils/errors');

const TRIP_CACHE_TTL_SECONDS = 300;

function tripCacheKey(tripId) {
  return `cache:trip:${tripId}`;
}

function toTripDto(row) {
  const dto = {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    destination: row.destination,
    startDate: formatDateOnly(row.start_date),
    endDate: formatDateOnly(row.end_date),
    budgetCents: row.budget_cents,
    currency: row.currency,
    description: row.description ?? '',
  };
  if (row.role) {
    dto.role = row.role;
  }
  return dto;
}

function validateTripPayload(payload, fallbackCurrency = 'MAD') {
  const title = assertNonEmptyString(payload.title, 'title', 150);
  const destination = assertNonEmptyString(payload.destination, 'destination', 150);
  const startDate = assertIsoDate(payload.startDate, 'startDate');
  const endDate = assertIsoDate(payload.endDate, 'endDate');

  if (endDate < startDate) {
    throw validationError('La date de fin doit être postérieure ou égale à la date de début.');
  }

  const budgetCents = assertIntInRange(payload.budgetCents ?? 0, 'budgetCents', 0, 2147483647);
  const description = assertOptionalString(payload.description, 'description', 2000);

  let currency = fallbackCurrency;
  if (payload.currency !== undefined && payload.currency !== null && String(payload.currency).trim() !== '') {
    currency = String(payload.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw validationError('La devise doit être un code ISO 4217 à 3 lettres majuscules (ex. MAD, EUR).');
    }
  }

  return {
    title,
    destination,
    startDate,
    endDate,
    budgetCents,
    currency,
    description,
  };
}

function validateDetailsPayload(payload) {
  const rawTags = payload.tags === undefined ? [] : payload.tags;
  if (!Array.isArray(rawTags)) {
    throw validationError('Le champ tags doit être un tableau de chaînes.');
  }
  const tags = rawTags.map((tag, idx) => assertNonEmptyString(tag, `tags[${idx}]`, 50));

  const rawInfo = payload.practicalInfo === undefined ? {} : payload.practicalInfo;
  if (typeof rawInfo !== 'object' || rawInfo === null || Array.isArray(rawInfo)) {
    throw validationError('Le champ practicalInfo doit être un objet.');
  }
  const practicalInfo = {
    transport: assertOptionalString(rawInfo.transport, 'practicalInfo.transport', 500),
    hebergement: assertOptionalString(rawInfo.hebergement, 'practicalInfo.hebergement', 500),
  };

  const rawChecklist = payload.checklist === undefined ? [] : payload.checklist;
  if (!Array.isArray(rawChecklist)) {
    throw validationError('Le champ checklist doit être un tableau.');
  }
  const checklist = rawChecklist.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw validationError(`L'élément checklist[${idx}] doit être un objet.`);
    }
    if (typeof item.done !== 'boolean') {
      throw validationError(`Le champ checklist[${idx}].done doit être un booléen.`);
    }
    return {
      label: assertNonEmptyString(item.label, `checklist[${idx}].label`, 200),
      done: item.done,
    };
  });

  return { tags, practicalInfo, checklist };
}

async function listTrips(userId, query) {
  const period = query.period ? String(query.period).trim() : 'all';
  if (!['all', 'upcoming', 'past'].includes(period)) {
    throw validationError('Le filtre period doit valoir all, upcoming ou past.');
  }

  const { page, limit, offset } = parsePagination(query);
  const { total, rows } = await tripsRepository.listTripsForUser(userId, { period, limit, offset });

  return {
    data: rows.map(toTripDto),
    page,
    total,
  };
}

async function createTrip(userId, payload) {
  const validated = validateTripPayload(payload);
  const created = await tripsRepository.createTripWithOwner({
    ownerId: userId,
    ...validated,
  });
  return toTripDto(created);
}

async function getTripDetail(tripId) {
  const cached = await getCachedJson(tripCacheKey(tripId));
  if (cached) {
    return cached;
  }

  const tripRow = await tripsRepository.findActiveTripById(tripId);
  if (!tripRow) {
    throw notFoundError('Voyage introuvable.');
  }

  const trip = toTripDto(tripRow);
  let details = null;
  let mongoAvailable = true;

  try {
    const doc = await tripsRepository.findTripDetails(tripId);
    details = doc || {
      tripId,
      tags: [],
      practicalInfo: { transport: '', hebergement: '' },
      checklist: [],
    };
  } catch (error) {
    mongoAvailable = false;
    console.warn(`MongoDB indisponible pour trip_details (${tripId}) :`, error.message);
  }

  const result = {
    ...trip,
    details,
    detailsUnavailable: !mongoAvailable,
  };

  if (mongoAvailable) {
    await setCachedJson(tripCacheKey(tripId), result, TRIP_CACHE_TTL_SECONDS);
  }

  return result;
}

async function updateTrip(tripId, currentCurrency, payload) {
  const validated = validateTripPayload(payload, currentCurrency);
  const updated = await tripsRepository.updateTrip(tripId, validated);
  if (!updated) {
    throw notFoundError('Voyage introuvable.');
  }

  await invalidateCacheKeys(tripCacheKey(tripId));
  return toTripDto(updated);
}

async function deleteTrip(tripId) {
  const deleted = await tripsRepository.softDeleteTrip(tripId);
  if (!deleted) {
    throw notFoundError('Voyage introuvable.');
  }
  await invalidateCacheKeys(tripCacheKey(tripId));
}

async function upsertTripDetails(tripId, payload) {
  const validated = validateDetailsPayload(payload);
  const details = await tripsRepository.upsertTripDetails(tripId, validated);
  await invalidateCacheKeys(tripCacheKey(tripId));
  return details;
}

module.exports = {
  listTrips,
  createTrip,
  getTripDetail,
  updateTrip,
  deleteTrip,
  upsertTripDetails,
};
