// SafeTrip Module M4 (Aya): Collection "itineraries" and tripId index

const dbName = process.env.MONGO_DB || process.env.MONGO_INITDB_DATABASE || 'safetrip';
const safetripDb = db.getSiblingDB(dbName);

const itinerariesValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['tripId', 'title', 'steps', 'notes', 'version'],
    properties: {
      tripId: {
        bsonType: 'string',
        minLength: 1,
      },
      title: {
        bsonType: 'string',
        minLength: 1,
      },
      version: {
        bsonType: ['int', 'long', 'double'],
        minimum: 1,
      },
      steps: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['stepId', 'date', 'title', 'place', 'activities'],
          properties: {
            stepId: { bsonType: 'string', minLength: 1 },
            date: { bsonType: 'string', minLength: 1 },
            title: { bsonType: 'string', minLength: 1 },
            place: { bsonType: 'string' },
            activities: {
              bsonType: 'array',
              items: {
                bsonType: 'object',
                required: ['activityId', 'start', 'end', 'title', 'description'],
                properties: {
                  activityId: { bsonType: 'string', minLength: 1 },
                  start: { bsonType: 'string' },
                  end: { bsonType: 'string' },
                  title: { bsonType: 'string', minLength: 1 },
                  description: { bsonType: 'string' },
                },
              },
            },
          },
        },
      },
      notes: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['noteId', 'authorId', 'text'],
          properties: {
            noteId: { bsonType: 'string', minLength: 1 },
            authorId: { bsonType: 'string', minLength: 1 },
            text: { bsonType: 'string', minLength: 1 },
          },
        },
      },
    },
  },
};

const existing = safetripDb.getCollectionInfos({ name: 'itineraries' });
if (existing.length === 0) {
  safetripDb.createCollection('itineraries', {
    validator: itinerariesValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Created collection: itineraries');
} else {
  safetripDb.runCommand({
    collMod: 'itineraries',
    validator: itinerariesValidator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('Updated validator for collection: itineraries');
}

safetripDb.getCollection('itineraries').createIndex(
  { tripId: 1 },
  { name: 'idx_itineraries_tripId' }
);
print('Ensured index idx_itineraries_tripId on itineraries');
