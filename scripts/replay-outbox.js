const path = require('node:path');
const postgres = require(path.resolve(__dirname, '../backend/src/config/postgres'));
const mongodb = require(path.resolve(__dirname, '../backend/src/config/mongodb'));
const journalService = require(path.resolve(__dirname, '../backend/src/modules/finance/journal.service'));

async function replayOutbox({ batchSize = 100 } = {}) {
  await postgres.connect();
  await mongodb.connect();
  return journalService.replayPendingOutbox({ batchSize });
}

async function runCli() {
  try {
    const result = await replayOutbox();
    console.log(JSON.stringify({ status: 'ok', ...result }));
  } catch (error) {
    console.error('Échec du rejeu de l’outbox financière :', error.message);
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([postgres.close(), mongodb.close()]);
  }
}

if (require.main === module) {
  runCli();
}

module.exports = {
  replayOutbox,
};
