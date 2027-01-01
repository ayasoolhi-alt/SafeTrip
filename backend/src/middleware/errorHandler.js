const { AppError } = require('../utils/errors');
const { isServiceUnavailableError } = require('../utils/validators');

function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route introuvable : ${req.method} ${req.path}`,
    },
  });
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION',
        message: 'Le corps de la requête contient un JSON invalide.',
      },
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  if (isServiceUnavailableError(err)) {
    return res.status(503).json({
      error: {
        code: 'UNAVAILABLE',
        message: 'Un service de base de données requis est temporairement indisponible.',
      },
    });
  }

  console.error('Erreur serveur non gérée :', err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Une erreur interne est survenue.',
    },
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
