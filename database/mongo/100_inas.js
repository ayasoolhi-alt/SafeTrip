// SafeTrip Module M2 (Inas): Collection "trip_details" and unique tripId index

const dbName = process.env.MONGO_DB || process.env.MONGO_INITDB_DATABASE || 'safetrip';
const safetripDb = db.getSiblingDB(dbName);

const tripDetailsValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['tripId', 'tags', 'practicalInfo', 'checklist'],
    properties: {
      tripId: {
        bsonType: 'string',
        minLength: 1,
      },
      tags: {
        bsonType: 'array',
        items: { bsonType: 'string' },
      },
      practicalInfo: {
        bsonType: 'object',
        properties: {
          transport: { bsonType: 'string' },
          hebergement: { bsonType: 'string' },
        },
      },
      checklist: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['label', 'done'],
          properties: {
            label: { bsonType: 'string' },
            done: { bsonType: 'bool' },
          },
        },
      },
    },
  },
};

const existing = safetripDb.getCollectionInfos({ name: 'trip_details' });
if (existing.length === 0) {
  safetripDb.createCollection('trip_details', {
    validator: tripDetailsValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Created collection: trip_details');
} else {
  safetripDb.runCommand({
    collMod: 'trip_details',
    validator: tripDetailsValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Updated validator for collection: trip_details');
}

safetripDb.getCollection('trip_details').createIndex(
  { tripId: 1 },
  { unique: true, name: 'uq_trip_details_tripId' }
);
print('Ensured unique index uq_trip_details_tripId on trip_details');
