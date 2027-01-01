const { Pool } = require('pg');

let pool;

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variable d'environnement requise : ${name}`);
  }
  return value;
}

function getPool() {
  if (pool) return pool;

  const port = Number.parseInt(process.env.PGPORT || '5432', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PGPORT doit être un entier compris entre 1 et 65535.');
  }

  pool = new Pool({
    host: required('PGHOST'),
    port,
    database: required('PGDATABASE'),
    user: required('PGUSER'),
    password: required('PGPASSWORD'),
  });

  pool.on('error', (error) => {
    console.error('Erreur inattendue dans le pool PostgreSQL.', error);
  });

  return pool;
}

async function connectPostgres() {
  const client = await getPool().connect();
  client.release();
  return pool;
}

async function closePostgres() {
  if (!pool) return;
  const currentPool = pool;
  pool = undefined;
  await currentPool.end();
}

module.exports = { getPool, connectPostgres, closePostgres };
