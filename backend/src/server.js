const env = require('./config/env');
const app = require('./app');
const postgres = require('./config/postgres');
const mongodb = require('./config/mongodb');
const redis = require('./config/redis');

let server = null;
let shuttingDown = false;

async function start() {
  // PostgreSQL est requis au démarrage normal (source de vérité relationnelle)
  await postgres.connect();
  console.log('PostgreSQL connecté.');

  // MongoDB et Redis sont initialisés avec tolérance de panne au démarrage (mode dégradé 503)
  try {
    await mongodb.connect();
    console.log('MongoDB connecté (Replica Set rs0).');
  } catch (error) {
    console.warn('MongoDB indisponible au démarrage (mode dégradé 503) :', error.message);
  }

  try {
    await redis.connect();
    console.log('Redis connecté (ACL).');
  } catch (error) {
    console.warn('Redis indisponible au démarrage (mode dégradé 503) :', error.message);
  }

  server = app.listen(env.port, () => {
    console.log(`SafeTrip backend à l'écoute sur http://127.0.0.1:${env.port}`);
  });
}

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`${signal} reçu, arrêt gracieux du serveur SafeTrip...`);

  if (server) {
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  await Promise.allSettled([
    postgres.close(),
    mongodb.close(),
    redis.close(),
  ]);
}

process.once('SIGINT', () => {
  shutdown('SIGINT').finally(() => process.exit(0));
});

process.once('SIGTERM', () => {
  shutdown('SIGTERM').finally(() => process.exit(0));
});

if (require.main === module) {
  start().catch((error) => {
    console.error('Échec critique du démarrage SafeTrip :', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  start,
  shutdown,
};
