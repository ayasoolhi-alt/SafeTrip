const { ObjectId } = require('mongodb');
const mongodb = require('../../config/mongodb');
const { unavailableError, validationError } = require('../../utils/errors');

async function getCollection() {
  try {
    const db = await mongodb.connect();
    return db.collection('itineraries');
  } catch {
    throw unavailableError('Service MongoDB indisponible pour les itinéraires.');
  }
}

function parseObjectId(rawId) {
  if (typeof rawId !== 'string' || !ObjectId.isValid(rawId)) {
    throw validationError('Identifiant itinéraire invalide.');
  }
  return new ObjectId(rawId);
}

async function listItineraries(tripId) {
  const col = await getCollection();
  try {
    return await col.find({ tripId }).sort({ _id: 1 }).toArray();
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB indisponible pour lire les itinéraires.');
    }
    throw error;
  }
}

async function findById(tripId, itId) {
  const col = await getCollection();
  const oid = parseObjectId(itId);
  try {
    return await col.findOne({ _id: oid, tripId });
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB indisponible.');
    }
    throw error;
  }
}

async function insertItinerary(doc) {
  const col = await getCollection();
  try {
    const res = await col.insertOne(doc);
    return { ...doc, _id: res.insertedId };
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB indisponible pour créer l’itinéraire.');
    }
    throw error;
  }
}

async function updateWithFilter(filter, update, arrayFilters = undefined) {
  const col = await getCollection();
  const options = { returnDocument: 'after' };
  if (arrayFilters) {
    options.arrayFilters = arrayFilters;
  }
  try {
    return await col.findOneAndUpdate(filter, update, options);
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB indisponible pour modifier l’itinéraire.');
    }
    throw error;
  }
}

async function deleteItinerary(filter) {
  const col = await getCollection();
  try {
    const res = await col.deleteOne(filter);
    return res.deletedCount > 0;
  } catch (error) {
    if (error.name && error.name.startsWith('Mongo')) {
      throw unavailableError('Service MongoDB indisponible pour supprimer l’itinéraire.');
    }
    throw error;
  }
}

module.exports = {
  parseObjectId,
  listItineraries,
  findById,
  insertItinerary,
  updateWithFilter,
  deleteItinerary,
};
