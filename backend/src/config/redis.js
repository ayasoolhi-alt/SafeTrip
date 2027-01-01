const Redis = require('ioredis');
const env = require('./env');

let client = null;
let connectPromise = null;
let closePromise = null;

function buildRedisOptions() {
  const {
    host,
    port,
    username,
    password,
    sentinels,
    masterName,
    sentinelUsername,
    sentinelPassword,
  } = env.redis;

  if (username && !password) {
    throw new Error('Configuration Redis incomplète : REDIS_PASSWORD est requis avec REDIS_USER.');
  }

  if (sentinelUsername && !sentinelPassword) {
    throw new Error(
      'Configuration Redis Sentinel incomplète : REDIS_SENTINEL_PASSWORD est requis avec REDIS_SENTINEL_USER.'
    );
  }

  const options = {
    lazyConnect: true,
    connectTimeout: 5000,
    commandTimeout: 5000,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  };

  // Authentification ACL/mot de passe vers le nœud de données Redis (standalone ou maître élu)
  if (username) {
    options.username = username;
  }

  if (password) {
    options.password = password;
  }

  if (sentinels.length > 0) {
    if (!masterName) {
      throw new Error('Configuration Redis Sentinel incomplète : REDIS_MASTER_NAME est requis.');
    }

    options.sentinels = sentinels.map((node) => ({ host: node.host, port: node.port }));
    options.name = masterName;
    options.role = 'master';

    // Authentification distincte vers les nœuds Sentinel eux-mêmes
    if (sentinelUsername) {
      options.sentinelUsername = sentinelUsername;
    }

    if (sentinelPassword) {
      options.sentinelPassword = sentinelPassword;
    }

    return options;
  }

  if (!host) {
    throw new Error('Configuration Redis incomplète : REDIS_HOST est requis.');
  }

  options.host = host;
  options.port = port;

  return options;
}

function getClient() {
  if (!client || client.status === 'end') {
    const instance = new Redis(buildRedisOptions());
    instance.on('error', (error) => {
      console.error('Erreur client Redis :', error.message);
    });
    client = instance;
  }

  return client;
}

async function connect() {
  while (closePromise) {
    await closePromise.catch(() => {});
  }

  if (connectPromise) {
    return connectPromise;
  }

  if (client && client.status === 'ready') {
    await client.ping();
    return client;
  }

  connectPromise = (async () => {
    const redisClient = getClient();

    try {
      if (redisClient.status === 'wait') {
        await redisClient.connect();
      }
      await redisClient.ping();
      return redisClient;
    } catch (error) {
      if (client === redisClient) {
        client = null;
      }
      redisClient.disconnect();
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

      if (!client) {
        return;
      }

      const currentClient = client;
      client = null;

      if (currentClient.status === 'wait' || currentClient.status === 'end') {
        currentClient.disconnect();
        return;
      }

      try {
        await currentClient.quit();
      } catch {
        currentClient.disconnect();
      }
    } finally {
      closePromise = null;
    }
  })();

  return closePromise;
}

module.exports = {
  getClient,
  connect,
  close,
};
