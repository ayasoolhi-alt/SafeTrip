const mongodb = require('../../config/mongodb');
const postgres = require('../../config/postgres');
const { parsePagination } = require('../../utils/validators');
const { unavailableError } = require('../../utils/errors');

async function getJournalCollection() {
  try {
    const db = await mongodb.connect();
    return db.collection('finance_journal');
  } catch {
    throw unavailableError('Service MongoDB indisponible pour le journal financier.');
  }
}

function normalizeJournalDocument(event) {
  return {
    eventId: String(event.eventId),
    tripId: String(event.tripId),
    actorId: String(event.actorId),
    action: String(event.action),
    entity: String(event.entity),
    snapshot: event.snapshot && typeof event.snapshot === 'object' ? event.snapshot : {},
    at: event.at instanceof Date ? event.at : new Date(event.at),
  };
}

function toHistoryEventDto(doc) {
  return {
    eventId: doc.eventId,
    tripId: doc.tripId,
    actorId: doc.actorId,
    action: doc.action,
    entity: doc.entity,
    snapshot: doc.snapshot,
    at: doc.at instanceof Date ? doc.at.toISOString() : doc.at,
  };
}

async function writeJournalEventIdempotent(event) {
  const col = await getJournalCollection();
  const doc = normalizeJournalDocument(event);

  try {
    await col.updateOne(
      { eventId: doc.eventId },
      { $setOnInsert: doc },
      { upsert: true }
    );
  } catch (error) {
    if (error.isAppError) {
      throw error;
    }
    throw unavailableError('Échec de l’écriture dans le journal financier MongoDB.');
  }
}

async function markOutboxProcessed(outboxId) {
  const pool = postgres.getPool();
  await pool.query(
    `UPDATE finance_outbox
     SET processed_at = NOW()
     WHERE id = $1 AND processed_at IS NULL`,
    [outboxId]
  );
}

async function publishOutboxEvent(outboxId, event) {
  try {
    await writeJournalEventIdempotent(event);
    await markOutboxProcessed(outboxId);
    return true;
  } catch (error) {
    console.warn(
      `Outbox ${outboxId} conservée en attente (MongoDB indisponible) :`,
      error.message
    );
    return false;
  }
}

async function replayPendingOutbox({ batchSize = 100 } = {}) {
  const pool = postgres.getPool();
  let processedCount = 0;
  const eventIds = [];

  while (true) {
    const res = await pool.query(
      `SELECT id, event
       FROM finance_outbox
       WHERE processed_at IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT $1`,
      [batchSize]
    );

    if (res.rows.length === 0) {
      break;
    }

    for (const row of res.rows) {
      const eventPayload = typeof row.event === 'string' ? JSON.parse(row.event) : row.event;
      await writeJournalEventIdempotent(eventPayload);
      await markOutboxProcessed(row.id);
      processedCount += 1;
      eventIds.push(eventPayload.eventId);
    }

    if (res.rows.length < batchSize) {
      break;
    }
  }

  return {
    processedCount,
    eventIds,
  };
}

async function listHistory(tripId, query = {}) {
  const { page, limit, offset } = parsePagination(query);
  const col = await getJournalCollection();

  try {
    const [total, docs] = await Promise.all([
      col.countDocuments({ tripId }),
      col
        .find({ tripId })
        .sort({ at: -1, _id: -1 })
        .skip(offset)
        .limit(limit)
        .toArray(),
    ]);

    return {
      data: docs.map(toHistoryEventDto),
      page,
      total,
    };
  } catch (error) {
    if (error.isAppError) {
      throw error;
    }
    throw unavailableError('Service MongoDB indisponible pour lire l’historique financier.');
  }
}

module.exports = {
  writeJournalEventIdempotent,
  publishOutboxEvent,
  replayPendingOutbox,
  listHistory,
};
