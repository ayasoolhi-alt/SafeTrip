const redis = require('../config/redis');

async function getReadyRedisClient() {
  const client = redis.getClient();
  if (client.status === 'wait') {
    await redis.connect();
  }
  return client;
}

async function getCachedJson(key) {
  try {
    const client = await getReadyRedisClient();
    const raw = await client.get(key);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw);
  } catch (error) {
    console.warn(`Cache Redis ignoré en lecture (${key}) :`, error.message);
    return null;
  }
}

async function setCachedJson(key, value, ttlSeconds) {
  try {
    const client = await getReadyRedisClient();
    await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (error) {
    console.warn(`Cache Redis ignoré en écriture (${key}) :`, error.message);
  }
}

async function invalidateCacheKeys(...keys) {
  const validKeys = keys.filter(Boolean);
  if (validKeys.length === 0) {
    return;
  }

  try {
    const client = await getReadyRedisClient();
    await client.del(...validKeys);
  } catch (error) {
    console.warn(`Invalidation cache Redis ignorée (${validKeys.join(', ')}) :`, error.message);
  }
}

module.exports = {
  getReadyRedisClient,
  getCachedJson,
  setCachedJson,
  invalidateCacheKeys,
};
