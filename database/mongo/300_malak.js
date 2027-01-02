// SafeTrip Module M6: Collection "finance_journal", strict JSON Schema validator and indexes

const dbName = process.env.MONGO_DB || process.env.MONGO_INITDB_DATABASE || 'safetrip';
const safetripDb = db.getSiblingDB(dbName);

const financeJournalValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['eventId', 'tripId', 'actorId', 'action', 'entity', 'snapshot', 'at'],
    properties: {
      eventId: {
        bsonType: 'string',
        minLength: 1,
      },
      tripId: {
        bsonType: 'string',
        minLength: 1,
      },
      actorId: {
        bsonType: 'string',
        minLength: 1,
      },
      action: {
        bsonType: 'string',
        minLength: 1,
      },
      entity: {
        bsonType: 'string',
        minLength: 1,
      },
      snapshot: {
        bsonType: 'object',
      },
      at: {
        bsonType: ['date', 'string'],
      },
    },
  },
};

const existing = safetripDb.getCollectionInfos({ name: 'finance_journal' });
if (existing.length === 0) {
  safetripDb.createCollection('finance_journal', {
    validator: financeJournalValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Created collection: finance_journal');
} else {
  safetripDb.runCommand({
    collMod: 'finance_journal',
    validator: financeJournalValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Updated validator for collection: finance_journal');
}

safetripDb.getCollection('finance_journal').createIndex(
  { eventId: 1 },
  { unique: true, name: 'uq_finance_journal_eventId' }
);

safetripDb.getCollection('finance_journal').createIndex(
  { tripId: 1, at: -1 },
  { name: 'idx_finance_journal_tripId_at' }
);
print('Ensured indexes uq_finance_journal_eventId and idx_finance_journal_tripId_at on finance_journal');
