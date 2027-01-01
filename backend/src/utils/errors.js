class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function validationError(message = 'Requête invalide.') {
  return new AppError(400, 'VALIDATION', message);
}

function unauthenticatedError(message = 'Authentification requise.') {
  return new AppError(401, 'UNAUTHENTICATED', message);
}

function forbiddenError(message = 'Accès refusé.') {
  return new AppError(403, 'FORBIDDEN', message);
}

function notFoundError(message = 'Ressource introuvable.') {
  return new AppError(404, 'NOT_FOUND', message);
}

function conflictError(message = 'Conflit avec l’état actuel de la ressource.') {
  return new AppError(409, 'CONFLICT', message);
}

function tooManyError(message = 'Trop de tentatives. Réessayez plus tard.') {
  return new AppError(429, 'TOO_MANY', message);
}

function unavailableError(message = 'Service temporairement indisponible.') {
  return new AppError(503, 'UNAVAILABLE', message);
}

function asyncHandler(handler) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

module.exports = {
  AppError,
  validationError,
  unauthenticatedError,
  forbiddenError,
  notFoundError,
  conflictError,
  tooManyError,
  unavailableError,
  asyncHandler,
};
