const { MongoClient } = require('mongodb');
const env = require('./env');

let client = null;
let db = null;
let connectPromise = null;
let closePromise = null;

async function connect() {
  while (closePromise) {
    await closePromise.catch(() => {});
  }

  if (db) {
    return db;
  }

  if (connectPromise) {
    return connectPromise;
  }

  const { uri, dbName } = env.mongodb;
  if (!uri || !dbName) {
    throw new Error('Configuration MongoDB incomplète : MONGO_URI et MONGO_DB sont requis.');
  }

  connectPromise = (async () => {
    const newClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });

    try {
      await newClient.connect();
      const database = newClient.db(dbName);
      await database.command({ ping: 1 });
      client = newClient;
      db = database;
      return db;
    } catch (error) {
      await newClient.close().catch(() => {});
      client = null;
      db = null;
      throw error;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

function getDb() {
  if (!db) {
    throw new Error('MongoDB non connecté. Appelez connect() avant getDb().');
  }

  return db;
}

function getClient() {
  if (!client) {
    throw new Error('MongoDB non connecté. Appelez connect() avant getClient().');
  }

  return client;
}

async function close() {
  if (closePromise) {
    return closePromise;
  }

  closePromise = (async () => {
    try {
      if (connectPromise) {
        await connectPromise.catch(() => {});
      }

      if (!client) {
        return;
      }

      const currentClient = client;
      client = null;
      db = null;
      await currentClient.close();
    } finally {
      closePromise = null;
    }
  })();

  return closePromise;
}

module.exports = {
  connect,
  close,
  getDb,
  getClient,
};
