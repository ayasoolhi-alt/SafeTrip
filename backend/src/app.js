const path = require('node:path');
const express = require('express');
const postgres = require('./config/postgres');
const mongodb = require('./config/mongodb');
const redis = require('./config/redis');
const { getReadyRedisClient } = require('./utils/cache');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const authRoutes = require('./modules/auth/auth.routes');
const tripsRoutes = require('./modules/trips/trips.routes');
const membersRoutes = require('./modules/members/members.routes');
const itineraryRoutes = require('./modules/itinerary/itinerary.routes');
const financeRoutes = require('./modules/finance/finance.routes');

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (_req, res) => {
  const status = {
    postgres: 'down',
    mongo: 'down',
    redis: 'down',
  };

  const [pgCheck, mongoCheck, redisCheck] = await Promise.allSettled([
    postgres.getPool().query('SELECT 1'),
    mongodb.connect().then((db) => db.command({ ping: 1 })),
    getReadyRedisClient().then((client) => client.ping()),
  ]);

  if (pgCheck.status === 'fulfilled') status.postgres = 'up';
  if (mongoCheck.status === 'fulfilled') status.mongo = 'up';
  if (redisCheck.status === 'fulfilled') status.redis = 'up';

  const allUp = status.postgres === 'up' && status.mongo === 'up' && status.redis === 'up';
  if (!allUp) {
    const downList = Object.entries(status)
      .filter(([, state]) => state !== 'up')
      .map(([name]) => name)
      .join(', ');

    return res.status(503).json({
      error: {
        code: 'UNAVAILABLE',
        message: `Un ou plusieurs services de base de données sont indisponibles : ${downList}.`,
      },
      databases: status,
    });
  }

  return res.status(200).json({
    data: {
      status: 'ok',
      databases: status,
    },
  });
});

app.use('/api', authRoutes);
app.use('/api', tripsRoutes);
app.use('/api', membersRoutes);
app.use('/api', itineraryRoutes);
app.use('/api', financeRoutes);

app.use(express.static(path.resolve(__dirname, '../../frontend')));

app.use('/api', notFoundHandler);
app.use(errorHandler);

module.exports = app;
