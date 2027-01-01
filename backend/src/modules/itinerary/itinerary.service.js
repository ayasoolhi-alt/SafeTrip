const crypto = require('node:crypto');
const itineraryRepository = require('./itinerary.repository');
const { getCachedJson, setCachedJson, invalidateCacheKeys } = require('../../utils/cache');
const {
  assertUuid,
  assertNonEmptyString,
  assertOptionalString,
  assertIsoDate,
  assertIntInRange,
} = require('../../utils/validators');
const {
  validationError,
  forbiddenError,
  notFoundError,
  conflictError,
} = require('../../utils/errors');

const ITINERARY_CACHE_TTL_SECONDS = 300;
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function itinCacheKey(tripId) {
  return `cache:itin:${tripId}`;
}

function toItineraryDto(doc) {
  const sortedSteps = [...(doc.steps || [])]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((step) => ({
      ...step,
      activities: [...(step.activities || [])].sort((a, b) => String(a.start).localeCompare(String(b.start))),
    }));

  return {
    id: String(doc._id),
    tripId: doc.tripId,
    title: doc.title,
    steps: sortedSteps,
    notes: doc.notes || [],
    version: doc.version,
  };
}

function validateTimeRange(start, end) {
  const startStr = assertNonEmptyString(start, 'start', 10);
  const endStr = assertNonEmptyString(end, 'end', 10);

  if (!TIME_REGEX.test(startStr) || !TIME_REGEX.test(endStr)) {
    throw validationError('Les horaires start et end doivent être au format HH:MM (24h).');
  }

  if (endStr <= startStr) {
    throw validationError('L’heure de fin doit être strictement postérieure à l’heure de début.');
  }

  return { start: startStr, end: endStr };
}

function validateStepDateWithinTrip(dateStr, tripMembership) {
  const validDate = assertIsoDate(dateStr, 'date');
  if (validDate < tripMembership.startDate || validDate > tripMembership.endDate) {
    throw validationError(
      `La date de l’étape (${validDate}) doit être comprise entre ${tripMembership.startDate} et ${tripMembership.endDate}.`
    );
  }
  return validDate;
}

function parseOptionalVersion(rawVersion) {
  if (rawVersion === undefined || rawVersion === null || rawVersion === '') {
    return null;
  }
  if (typeof rawVersion === 'boolean' || !/^\d+$/.test(String(rawVersion).trim())) {
    throw validationError('Le champ version doit être un entier positif.');
  }
  return assertIntInRange(Number(String(rawVersion).trim()), 'version', 1, 2147483647);
}

async function listItineraries(tripId) {
  const cached = await getCachedJson(itinCacheKey(tripId));
  if (cached) {
    return cached;
  }

  const docs = await itineraryRepository.listItineraries(tripId);
  const result = docs.map(toItineraryDto);
  await setCachedJson(itinCacheKey(tripId), result, ITINERARY_CACHE_TTL_SECONDS);
  return result;
}

async function createItinerary(tripId, { title }) {
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const created = await itineraryRepository.insertItinerary({
    tripId,
    title: cleanTitle,
    steps: [],
    notes: [],
    version: 1,
  });
  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(created);
}

async function updateItinerary(tripId, itId, { title, version }) {
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const expectedVersion = assertIntInRange(version, 'version', 1, 2147483647);
  const oid = itineraryRepository.parseObjectId(itId);

  const updated = await itineraryRepository.updateWithFilter(
    { _id: oid, tripId, version: expectedVersion },
    { $set: { title: cleanTitle }, $inc: { version: 1 } }
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    if (!existing) {
      throw notFoundError('Itinéraire introuvable.');
    }
    throw conflictError('Conflit de version sur cet itinéraire. Rechargez les données avant de réessayer.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function deleteItinerary(tripId, itId, version) {
  const oid = itineraryRepository.parseObjectId(itId);
  const expectedVersion = parseOptionalVersion(version);
  const filter = expectedVersion === null
    ? { _id: oid, tripId }
    : { _id: oid, tripId, version: expectedVersion };

  const deleted = await itineraryRepository.deleteItinerary(filter);
  if (!deleted) {
    const existing = await itineraryRepository.findById(tripId, itId);
    if (!existing) {
      throw notFoundError('Itinéraire introuvable.');
    }
    throw conflictError('Conflit de version lors de la suppression de l’itinéraire.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
}

async function addStep(tripMembership, itId, { date, title, place, version }) {
  const validDate = validateStepDateWithinTrip(date, tripMembership);
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const cleanPlace = assertOptionalString(place, 'place', 200);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const step = {
    stepId: crypto.randomUUID(),
    date: validDate,
    title: cleanTitle,
    place: cleanPlace,
    activities: [],
  };

  const filter = expectedVersion === null
    ? { _id: oid, tripId: tripMembership.tripId }
    : { _id: oid, tripId: tripMembership.tripId, version: expectedVersion };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    { $push: { steps: step }, $inc: { version: 1 } }
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripMembership.tripId, itId);
    if (!existing) {
      throw notFoundError('Itinéraire introuvable.');
    }
    throw conflictError('Conflit de version sur cet itinéraire.');
  }

  await invalidateCacheKeys(itinCacheKey(tripMembership.tripId));
  return toItineraryDto(updated);
}

async function updateStep(tripMembership, itId, rawStepId, { date, title, place, version }) {
  const stepId = assertUuid(rawStepId, 'stepId');
  const validDate = validateStepDateWithinTrip(date, tripMembership);
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const cleanPlace = assertOptionalString(place, 'place', 200);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const filter = {
    _id: oid,
    tripId: tripMembership.tripId,
    'steps.stepId': stepId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    {
      $set: {
        'steps.$[step].date': validDate,
        'steps.$[step].title': cleanTitle,
        'steps.$[step].place': cleanPlace,
      },
      $inc: { version: 1 },
    },
    [{ 'step.stepId': stepId }]
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripMembership.tripId, itId);
    if (!existing || !existing.steps.some((s) => s.stepId === stepId)) {
      throw notFoundError('Étape introuvable.');
    }
    throw conflictError('Conflit de version lors de la modification de l’étape.');
  }

  await invalidateCacheKeys(itinCacheKey(tripMembership.tripId));
  return toItineraryDto(updated);
}

async function deleteStep(tripId, itId, rawStepId, version) {
  const stepId = assertUuid(rawStepId, 'stepId');
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const filter = {
    _id: oid,
    tripId,
    'steps.stepId': stepId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    { $pull: { steps: { stepId } }, $inc: { version: 1 } }
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    if (!existing || !existing.steps.some((s) => s.stepId === stepId)) {
      throw notFoundError('Étape introuvable.');
    }
    throw conflictError('Conflit de version lors de la suppression de l’étape.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function addActivity(tripId, itId, rawStepId, { start, end, title, description, version }) {
  const stepId = assertUuid(rawStepId, 'stepId');
  const times = validateTimeRange(start, end);
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const cleanDesc = assertOptionalString(description, 'description', 1000);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const activity = {
    activityId: crypto.randomUUID(),
    start: times.start,
    end: times.end,
    title: cleanTitle,
    description: cleanDesc,
  };

  const filter = {
    _id: oid,
    tripId,
    'steps.stepId': stepId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    {
      $push: { 'steps.$[step].activities': activity },
      $inc: { version: 1 },
    },
    [{ 'step.stepId': stepId }]
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    if (!existing || !existing.steps.some((s) => s.stepId === stepId)) {
      throw notFoundError('Étape introuvable.');
    }
    throw conflictError('Conflit de version lors de l’ajout de l’activité.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function updateActivity(tripId, itId, rawStepId, rawActivityId, { start, end, title, description, version }) {
  const stepId = assertUuid(rawStepId, 'stepId');
  const activityId = assertUuid(rawActivityId, 'activityId');
  const times = validateTimeRange(start, end);
  const cleanTitle = assertNonEmptyString(title, 'title', 150);
  const cleanDesc = assertOptionalString(description, 'description', 1000);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const filter = {
    _id: oid,
    tripId,
    'steps.stepId': stepId,
    'steps.activities.activityId': activityId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    {
      $set: {
        'steps.$[step].activities.$[act].start': times.start,
        'steps.$[step].activities.$[act].end': times.end,
        'steps.$[step].activities.$[act].title': cleanTitle,
        'steps.$[step].activities.$[act].description': cleanDesc,
      },
      $inc: { version: 1 },
    },
    [{ 'step.stepId': stepId }, { 'act.activityId': activityId }]
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    const hasActivity = existing && existing.steps.some(
      (s) => s.stepId === stepId && (s.activities || []).some((a) => a.activityId === activityId)
    );
    if (!hasActivity) {
      throw notFoundError('Activité introuvable.');
    }
    throw conflictError('Conflit de version lors de la modification de l’activité.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function deleteActivity(tripId, itId, rawStepId, rawActivityId, version) {
  const stepId = assertUuid(rawStepId, 'stepId');
  const activityId = assertUuid(rawActivityId, 'activityId');
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const filter = {
    _id: oid,
    tripId,
    'steps.stepId': stepId,
    'steps.activities.activityId': activityId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    {
      $pull: { 'steps.$[step].activities': { activityId } },
      $inc: { version: 1 },
    },
    [{ 'step.stepId': stepId }]
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    const hasActivity = existing && existing.steps.some(
      (s) => s.stepId === stepId && (s.activities || []).some((a) => a.activityId === activityId)
    );
    if (!hasActivity) {
      throw notFoundError('Activité introuvable.');
    }
    throw conflictError('Conflit de version lors de la suppression de l’activité.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function addNote(tripId, itId, authorId, { text, version }) {
  const cleanText = assertNonEmptyString(text, 'text', 1000);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const note = {
    noteId: crypto.randomUUID(),
    authorId,
    text: cleanText,
  };

  const filter = {
    _id: oid,
    tripId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    { $push: { notes: note }, $inc: { version: 1 } }
  );

  if (!updated) {
    const existing = await itineraryRepository.findById(tripId, itId);
    if (!existing) {
      throw notFoundError('Itinéraire introuvable.');
    }
    throw conflictError('Conflit de version lors de l’ajout de la note.');
  }

  await invalidateCacheKeys(itinCacheKey(tripId));
  return toItineraryDto(updated);
}

async function updateNote(tripMembership, userId, itId, rawNoteId, { text, version }) {
  const noteId = assertUuid(rawNoteId, 'noteId');
  const cleanText = assertNonEmptyString(text, 'text', 1000);
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const existing = await itineraryRepository.findById(tripMembership.tripId, itId);
  const targetNote = existing && (existing.notes || []).find((n) => n.noteId === noteId);
  if (!targetNote) {
    throw notFoundError('Note introuvable.');
  }

  if (targetNote.authorId !== userId && tripMembership.role !== 'OWNER') {
    throw forbiddenError('Seul l’auteur ou le propriétaire du voyage peut modifier cette note.');
  }

  const filter = {
    _id: oid,
    tripId: tripMembership.tripId,
    'notes.noteId': noteId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    { $set: { 'notes.$[n].text': cleanText }, $inc: { version: 1 } },
    [{ 'n.noteId': noteId }]
  );

  if (!updated) {
    throw conflictError('Conflit de version lors de la modification de la note.');
  }

  await invalidateCacheKeys(itinCacheKey(tripMembership.tripId));
  return toItineraryDto(updated);
}

async function deleteNote(tripMembership, userId, itId, rawNoteId, version) {
  const noteId = assertUuid(rawNoteId, 'noteId');
  const expectedVersion = parseOptionalVersion(version);
  const oid = itineraryRepository.parseObjectId(itId);

  const existing = await itineraryRepository.findById(tripMembership.tripId, itId);
  const targetNote = existing && (existing.notes || []).find((n) => n.noteId === noteId);
  if (!targetNote) {
    throw notFoundError('Note introuvable.');
  }

  if (targetNote.authorId !== userId && tripMembership.role !== 'OWNER') {
    throw forbiddenError('Seul l’auteur ou le propriétaire du voyage peut supprimer cette note.');
  }

  const filter = {
    _id: oid,
    tripId: tripMembership.tripId,
    'notes.noteId': noteId,
    ...(expectedVersion !== null ? { version: expectedVersion } : {}),
  };

  const updated = await itineraryRepository.updateWithFilter(
    filter,
    { $pull: { notes: { noteId } }, $inc: { version: 1 } }
  );

  if (!updated) {
    throw conflictError('Conflit de version lors de la suppression de la note.');
  }

  await invalidateCacheKeys(itinCacheKey(tripMembership.tripId));
  return toItineraryDto(updated);
}

module.exports = {
  listItineraries,
  createItinerary,
  updateItinerary,
  deleteItinerary,
  addStep,
  updateStep,
  deleteStep,
  addActivity,
  updateActivity,
  deleteActivity,
  addNote,
  updateNote,
  deleteNote,
};
