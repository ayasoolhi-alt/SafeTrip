const { validationError, conflictError, unavailableError } = require('./errors');

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isUuidV4(value) {
  return typeof value === 'string' && UUID_V4_REGEX.test(value.trim());
}

function assertUuid(value, fieldName = 'identifiant') {
  if (!isUuidV4(value)) {
    throw validationError(`Le champ ${fieldName} doit être un UUID v4 valide.`);
  }
  return value.trim().toLowerCase();
}

function assertNonEmptyString(value, fieldName, maxLength = 255) {
  if (typeof value !== 'string') {
    throw validationError(`Le champ ${fieldName} est requis.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw validationError(`Le champ ${fieldName} ne peut pas être vide.`);
  }
  if (trimmed.length > maxLength) {
    throw validationError(`Le champ ${fieldName} ne doit pas dépasser ${maxLength} caractères.`);
  }
  return trimmed;
}

function assertOptionalString(value, fieldName, maxLength = 2000) {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw validationError(`Le champ ${fieldName} doit être une chaîne de caractères.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw validationError(`Le champ ${fieldName} ne doit pas dépasser ${maxLength} caractères.`);
  }
  return trimmed;
}

function assertEmail(value) {
  const normalized = assertNonEmptyString(value, 'email', 255).toLowerCase();
  if (!EMAIL_REGEX.test(normalized)) {
    throw validationError('Adresse e-mail invalide.');
  }
  return normalized;
}

function assertIsoDate(value, fieldName) {
  if (typeof value !== 'string') {
    throw validationError(`La date ${fieldName} doit être au format ISO YYYY-MM-DD.`);
  }
  const trimmed = value.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw validationError(`La date ${fieldName} doit être au format ISO YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dateObj = new Date(Date.UTC(year, month - 1, day));

  if (
    dateObj.getUTCFullYear() !== year ||
    dateObj.getUTCMonth() !== month - 1 ||
    dateObj.getUTCDate() !== day
  ) {
    throw validationError(`La date ${fieldName} est invalide.`);
  }

  return trimmed;
}

function assertIntInRange(value, fieldName, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw validationError(`Le champ ${fieldName} doit être un entier compris entre ${min} et ${max}.`);
  }
  return value;
}

function parsePagination(query, { defaultLimit = 20, maxLimit = 100 } = {}) {
  let page = 1;
  if (query.page !== undefined && query.page !== '') {
    const rawPage = String(query.page).trim();
    if (!/^\d+$/.test(rawPage)) {
      throw validationError('Le paramètre page doit être un entier positif.');
    }
    page = Number(rawPage);
    if (!Number.isSafeInteger(page) || page < 1) {
      throw validationError('Le paramètre page doit être supérieur ou égal à 1.');
    }
  }

  let limit = defaultLimit;
  if (query.limit !== undefined && query.limit !== '') {
    const rawLimit = String(query.limit).trim();
    if (!/^\d+$/.test(rawLimit)) {
      throw validationError('Le paramètre limit doit être un entier positif.');
    }
    limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) {
      throw validationError(`Le paramètre limit doit être compris entre 1 et ${maxLimit}.`);
    }
  }

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

function formatDateOnly(value) {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value;
}

function isServiceUnavailableError(error) {
  if (!error) return false;
  const unavailableCodes = new Set([
    'ECONNREFUSED',
    'ENOTFOUND',
    'EHOSTUNREACH',
    'ETIMEDOUT',
    'ECONNRESET',
    '57P01',
    '57P02',
    '57P03',
    '08001',
    '08006',
  ]);

  if (unavailableCodes.has(error.code)) {
    return true;
  }

  if (
    error.name === 'MongoServerSelectionError' ||
    error.name === 'MongoNetworkError' ||
    error.name === 'MongoNetworkTimeoutError' ||
    error.name === 'MaxRetriesPerRequestError'
  ) {
    return true;
  }

  if (typeof error.message === 'string') {
    const msg = error.message.toLowerCase();
    if (
      msg.includes('connection is closed') ||
      msg.includes('connect etimedout') ||
      msg.includes('connect econnrefused') ||
      msg.includes('command timed out') ||
      msg.includes('mongodb non connecté')
    ) {
      return true;
    }
  }

  return false;
}

function mapPgError(error) {
  if (!error) return error;
  if (error.code === '23505') {
    return conflictError('Cette ressource existe déjà.');
  }
  if (error.code === '23514' || error.code === '22P02') {
    return validationError('Les données fournies ne respectent pas les contraintes attendues.');
  }
  if (isServiceUnavailableError(error)) {
    return unavailableError('Base de données temporairement indisponible.');
  }
  return error;
}

module.exports = {
  isUuidV4,
  assertUuid,
  assertNonEmptyString,
  assertOptionalString,
  assertEmail,
  assertIsoDate,
  assertIntInRange,
  parsePagination,
  formatDateOnly,
  isServiceUnavailableError,
  mapPgError,
};
