const { Pool } = require('pg');
const env = require('./env');

let pool = null;
let isConnected = false;
let connectPromise = null;
let closePromise = null;

function buildPoolConfig() {
  const { host, port, database, user, password } = env.postgres;

  if (!host || !database || !user || !password) {
    throw new Error(
      'Configuration PostgreSQL incomplète : PGHOST, PGDATABASE, PGUSER et PGPASSWORD sont requis.'
    );
  }

  return {
    host,
    port,
    database,
    user,
    password,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  };
}

function getPool() {
  if (!pool) {
    const instance = new Pool(buildPoolConfig());
    instance.on('error', (error) => {
      console.error('Erreur inattendue sur le pool PostgreSQL :', error.message);
    });
    pool = instance;
  }

  return pool;
}

async function connect() {
  while (closePromise) {
    await closePromise.catch(() => {});
  }

  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    const activePool = getPool();
    const wasConnected = isConnected;

    try {
      const client = await activePool.connect();
      try {
        await client.query('SELECT 1');
      } finally {
        client.release();
      }
      isConnected = true;
      return activePool;
    } catch (error) {
      if (!wasConnected) {
        if (pool === activePool) {
          pool = null;
        }
        await activePool.end().catch(() => {});
      }
      throw error;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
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

      if (!pool) {
        isConnected = false;
        return;
      }

      const currentPool = pool;
      pool = null;
      isConnected = false;
      await currentPool.end();
    } finally {
      closePromise = null;
    }
  })();

  return closePromise;
}

module.exports = {
  getPool,
  connect,
  close,
};
