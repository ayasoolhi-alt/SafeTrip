const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const env = require('../../config/env');
const authRepository = require('./auth.repository');
const { getReadyRedisClient } = require('../../utils/cache');
const {
  assertNonEmptyString,
  assertOptionalString,
  assertEmail,
} = require('../../utils/validators');
const {
  validationError,
  unauthenticatedError,
  notFoundError,
  conflictError,
  tooManyError,
  unavailableError,
} = require('../../utils/errors');

const BCRYPT_ROUNDS = 10;
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 900;

function toUserDto(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
  };
}

async function register({ name, email, password }) {
  const cleanName = assertNonEmptyString(name, 'name', 120);
  const cleanEmail = assertEmail(email);
  const cleanPassword = assertNonEmptyString(password, 'password', 200);

  if (cleanPassword.length < 8) {
    throw validationError('Le mot de passe doit contenir au moins 8 caractères.');
  }

  const existing = await authRepository.findUserByEmail(cleanEmail);
  if (existing) {
    throw conflictError('Cette adresse e-mail est déjà utilisée.');
  }

  const passwordHash = await bcrypt.hash(cleanPassword, BCRYPT_ROUNDS);
  const created = await authRepository.createUser({
    name: cleanName,
    email: cleanEmail,
    passwordHash,
  });

  return toUserDto(created);
}

async function login({ email, password }) {
  const cleanEmail = assertEmail(email);
  const cleanPassword = assertNonEmptyString(password, 'password', 200);

  let redisClient;
  try {
    redisClient = await getReadyRedisClient();
  } catch {
    throw unavailableError('Service Redis indisponible pour la connexion.');
  }

  const rateLimitKey = `rl:login:${cleanEmail}`;
  let currentAttempts;
  try {
    const raw = await redisClient.get(rateLimitKey);
    currentAttempts = raw ? Number.parseInt(raw, 10) : 0;
  } catch {
    throw unavailableError('Service Redis indisponible pour la connexion.');
  }

  if (currentAttempts >= LOGIN_MAX_ATTEMPTS) {
    throw tooManyError('Trop de tentatives de connexion. Réessayez dans 15 minutes.');
  }

  const user = await authRepository.findUserByEmail(cleanEmail);
  const passwordValid = user ? await bcrypt.compare(cleanPassword, user.password_hash) : false;

  if (!passwordValid) {
    try {
      const nextCount = await redisClient.incr(rateLimitKey);
      if (nextCount === 1) {
        await redisClient.expire(rateLimitKey, LOGIN_WINDOW_SECONDS);
      }
    } catch {
      throw unavailableError('Service Redis indisponible pour la limitation de connexion.');
    }
    throw unauthenticatedError('Adresse e-mail ou mot de passe incorrect.');
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const sessionKey = `sess:${token}`;

  try {
    await redisClient.del(rateLimitKey);
    await redisClient.set(sessionKey, user.id, 'EX', env.session.ttlSeconds);
  } catch {
    throw unavailableError('Service de session Redis indisponible.');
  }

  return {
    user: toUserDto(user),
    token,
  };
}

async function logout(token) {
  if (!token) {
    return;
  }
  try {
    const redisClient = await getReadyRedisClient();
    await redisClient.del(`sess:${token}`);
  } catch {
    throw unavailableError('Service de session Redis indisponible.');
  }
}

async function getProfile(userId) {
  const user = await authRepository.findUserById(userId);
  if (!user) {
    throw notFoundError('Utilisateur introuvable.');
  }
  return toUserDto(user);
}

async function updateProfile(userId, { name, phone }) {
  const cleanName = assertNonEmptyString(name, 'name', 120);
  const cleanPhoneRaw = assertOptionalString(phone, 'phone', 30);
  const cleanPhone = cleanPhoneRaw === '' ? null : cleanPhoneRaw;

  const updated = await authRepository.updateUserProfile(userId, {
    name: cleanName,
    phone: cleanPhone,
  });

  if (!updated) {
    throw notFoundError('Utilisateur introuvable.');
  }

  return toUserDto(updated);
}

module.exports = {
  register,
  login,
  logout,
  getProfile,
  updateProfile,
};
