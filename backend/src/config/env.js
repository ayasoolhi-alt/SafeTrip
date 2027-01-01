const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const parsedPort = Number.parseInt(process.env.PORT ?? '3000', 10);

if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
  throw new Error('PORT doit être un entier compris entre 1 et 65535.');
}

module.exports = Object.freeze({
  port: parsedPort,
});
