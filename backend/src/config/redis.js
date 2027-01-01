const Redis = require('ioredis');

let redis;

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variable d'environnement requise : ${name}`);
  }
  return value;
}

function getRedis() {
  if (redis) return redis;

  const port = Number.parseInt(process.env.REDIS_PORT || '6379', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('REDIS_PORT doit être un entier compris entre 1 et 65535.');
  }

  redis = new Redis({
    host: required('REDIS_HOST'),
    port,
    password: process.env.REDIS_PASSWORD || undefined,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });

  redis.on('error', (error) => {
    console.error('Erreur de connexion Redis.', error);
  });

  return redis;
}

async function connectRedis() {
  const connection = getRedis();
  if (connection.status === 'wait') {
    await connection.connect();
  }
  return connection;
}

async function closeRedis() {
  if (!redis) return;

  const currentRedis = redis;
  redis = undefined;
  if (currentRedis.status === 'end') return;
  if (currentRedis.status === 'wait') {
    currentRedis.disconnect();
    return;
  }
  await currentRedis.quit();
}

module.exports = { getRedis, connectRedis, closeRedis };
