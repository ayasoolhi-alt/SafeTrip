const { MongoClient } = require('mongodb');

let client;
let connecting;

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variable d'environnement requise : ${name}`);
  }
  return value;
}

async function connectMongo() {
  const databaseName = required('MONGO_DB');
  if (client) return client.db(databaseName);
  if (connecting) {
    const connectedClient = await connecting;
    return connectedClient.db(databaseName);
  }

  const nextClient = new MongoClient(required('MONGO_URI'));
  connecting = nextClient.connect();

  try {
    client = await connecting;
    return client.db(databaseName);
  } catch (error) {
    await nextClient.close().catch(() => {});
    throw error;
  } finally {
    connecting = undefined;
  }
}

async function closeMongo() {
  if (connecting) {
    await connecting.catch(() => {});
  }
  if (!client) return;

  const currentClient = client;
  client = undefined;
  await currentClient.close();
}

module.exports = { connectMongo, closeMongo };
