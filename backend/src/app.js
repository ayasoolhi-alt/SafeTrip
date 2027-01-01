const express = require('express');

const app = express();

app.disable('x-powered-by');
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.status(200).json({ data: { status: 'ok' } });
});

app.use((req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route introuvable : ${req.method} ${req.path}`,
    },
  });
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Le corps de la requête contient un JSON invalide.',
      },
    });
  }

  const status = Number.isInteger(err.status) ? err.status : 500;
  const code = status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR';

  if (status >= 500) {
    console.error(err);
  }

  return res.status(status).json({
    error: {
      code,
      message: status >= 500 ? 'Une erreur interne est survenue.' : err.message,
    },
  });
});

module.exports = app;
