const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

function parseIntegerInRange(rawValue, fallback, name, min, max) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    if (fallback === null || fallback === undefined) {
      throw new Error(`${name} doit être un entier compris entre ${min} et ${max}.`);
    }
    return fallback;
  }

  const normalized = String(rawValue).trim();
  if (!/^-?\d+$/.test(normalized)) {
    throw new Error(`${name} doit être un entier compris entre ${min} et ${max}.`);
  }

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} doit être un entier compris entre ${min} et ${max}.`);
  }

  return parsed;
}

function parseRedisSentinels(rawValue) {
  if (!rawValue || String(rawValue).trim() === '') {
    return [];
  }

  return String(rawValue)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      if (/\s/.test(entry)) {
        throw new Error(`Entrée REDIS_SENTINELS invalide : "${entry}" (format attendu host:port).`);
      }

      const separatorIndex = entry.lastIndexOf(':');
      if (separatorIndex <= 0 || separatorIndex === entry.length - 1) {
        throw new Error(`Entrée REDIS_SENTINELS invalide : "${entry}" (format attendu host:port).`);
      }

      const host = entry.slice(0, separatorIndex);
      const port = parseIntegerInRange(
        entry.slice(separatorIndex + 1),
        null,
        `Port Sentinel dans "${entry}"`,
        1,
        65535
      );

      if (!host) {
        throw new Error(`Hôte Sentinel manquant dans REDIS_SENTINELS : "${entry}".`);
      }

      return Object.freeze({ host, port });
    });
}

function cleanString(value, fallback = '') {
  if (value === undefined || value === null) {
    return fallback;
  }
  const trimmed = String(value).trim();
  return trimmed === '' ? fallback : trimmed;
}

const env = Object.freeze({
  nodeEnv: cleanString(process.env.NODE_ENV, 'development'),
  port: parseIntegerInRange(process.env.PORT, 3000, 'PORT', 1, 65535),
  session: Object.freeze({
    cookieName: cleanString(process.env.SESSION_COOKIE_NAME, 'sid'),
    ttlSeconds: parseIntegerInRange(
      process.env.SESSION_TTL_SECONDS,
      7200,
      'SESSION_TTL_SECONDS',
      1,
      Number.MAX_SAFE_INTEGER
    ),
  }),
  postgres: Object.freeze({
    host: cleanString(process.env.PGHOST, 'localhost'),
    port: parseIntegerInRange(process.env.PGPORT, 5432, 'PGPORT', 1, 65535),
    database: cleanString(process.env.PGDATABASE, 'safetrip'),
    user: cleanString(process.env.PGUSER),
    password: process.env.PGPASSWORD ?? '',
  }),
  mongodb: Object.freeze({
    uri: cleanString(process.env.MONGO_URI),
    dbName: cleanString(process.env.MONGO_DB, 'safetrip'),
  }),
  redis: Object.freeze({
    host: cleanString(process.env.REDIS_HOST, 'localhost'),
    port: parseIntegerInRange(process.env.REDIS_PORT, 6379, 'REDIS_PORT', 1, 65535),
    username: cleanString(process.env.REDIS_USER),
    password: process.env.REDIS_PASSWORD ?? '',
    sentinels: Object.freeze(parseRedisSentinels(process.env.REDIS_SENTINELS)),
    masterName: cleanString(process.env.REDIS_MASTER_NAME, 'safetrip-master'),
    sentinelUsername: cleanString(process.env.REDIS_SENTINEL_USER),
    sentinelPassword: process.env.REDIS_SENTINEL_PASSWORD ?? '',
  }),
});

module.exports = env;
