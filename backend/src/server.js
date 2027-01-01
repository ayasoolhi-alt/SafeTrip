const app = require('./app');
const { port } = require('./config/env');

const server = app.listen(port, () => {
  console.log(`SafeTrip backend écoute sur le port ${port}.`);
});

function shutdown(signal) {
  console.log(`${signal} reçu, arrêt du serveur...`);
  server.close((error) => {
    if (error) {
      console.error('Échec de l’arrêt du serveur.', error);
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
