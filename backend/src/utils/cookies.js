const env = require('../config/env');

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

function buildCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: env.nodeEnv === 'production',
  };
}

function setSessionCookie(res, token) {
  res.cookie(env.session.cookieName, token, {
    ...buildCookieOptions(),
    maxAge: env.session.ttlSeconds * 1000,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(env.session.cookieName, buildCookieOptions());
}

module.exports = {
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
};
