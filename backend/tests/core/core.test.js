const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const app = require('../../src/app');
const postgres = require('../../src/config/postgres');
const mongodb = require('../../src/config/mongodb');
const redis = require('../../src/config/redis');

let server;
let baseUrl;
const createdUserIds = [];
const createdTripIds = [];
const createdRedisKeys = [];

function extractSidCookie(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  const match = /sid=([^;]+)/.exec(setCookie);
  return match ? `sid=${match[1]}` : '';
}

describe('Core backend & middleware integration', () => {
  before(async () => {
    await postgres.connect();
    await mongodb.connect();
    await redis.connect();
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    try {
      const pool = postgres.getPool();
      if (createdTripIds.length > 0) {
        await pool.query('DELETE FROM trip_members WHERE trip_id = ANY($1::uuid[])', [createdTripIds]).catch(() => {});
        // Cleanup uses owner-less soft-deleted cleanup via test user or leaves only if allowed;
        // safetrip_app cannot DELETE trips, so clean redis keys and close gracefully.
      }
      if (createdRedisKeys.length > 0) {
        await redis.getClient().del(...createdRedisKeys).catch(() => {});
      }
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      await Promise.allSettled([postgres.close(), mongodb.close(), redis.close()]);
    }
  });

  it('GET /api/health returns 200 with all three databases up', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.data.status, 'ok');
    assert.deepEqual(body.data.databases, { postgres: 'up', mongo: 'up', redis: 'up' });
  });

  it('serves static frontend HTML pages on the same origin', async () => {
    for (const page of [
      '/index.html',
      '/login.html',
      '/register.html',
      '/auth.html',
      '/dashboard.html',
      '/profile.html',
      '/trips.html',
      '/trip-form.html',
      '/trip.html',
      '/members.html',
      '/itinerary.html',
      '/expenses.html',
      '/payments.html',
    ]) {
      const res = await fetch(`${baseUrl}${page}`);
      assert.equal(res.status, 200, `Expected 200 for ${page}`);
      const html = await res.text();
      assert.ok(html.includes('SafeTrip'));
    }
  });

  it('rejects unauthenticated requests with 401 UNAUTHENTICATED', async () => {
    const res = await fetch(`${baseUrl}/api/trips`);
    const body = await res.json();
    assert.equal(res.status, 401);
    assert.equal(body.error.code, 'UNAUTHENTICATED');
  });

  it('rejects malformed JSON bodies with 400 VALIDATION', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken": ',
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.error.code, 'VALIDATION');
  });

  it('returns 404 NOT_FOUND for unknown API routes', async () => {
    const res = await fetch(`${baseUrl}/api/unknown-endpoint`);
    const body = await res.json();
    assert.equal(res.status, 404);
    assert.equal(body.error.code, 'NOT_FOUND');
  });

  it('enforces 403 FORBIDDEN for non-members and 404 NOT_FOUND for unknown tripId', async () => {
    const suffix = crypto.randomUUID();
    const u1Email = `core-owner-${suffix}@safetrip.test`;
    const u2Email = `core-other-${suffix}@safetrip.test`;

    const r1 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Core Owner', email: u1Email, password: 'Password123!' }),
    });
    assert.equal(r1.status, 201);
    createdUserIds.push((await r1.json()).data.id);

    const l1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u1Email, password: 'Password123!' }),
    });
    const cookie1 = extractSidCookie(l1);
    createdRedisKeys.push(`sess:${cookie1.slice(4)}`);

    const tripRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({
        title: 'Core Isolation Trip',
        destination: 'Rabat',
        startDate: '2027-07-01',
        endDate: '2027-07-05',
        budgetCents: 50000,
      }),
    });
    assert.equal(tripRes.status, 201);
    const tripId = (await tripRes.json()).data.id;
    createdTripIds.push(tripId);

    const r2 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Core Other', email: u2Email, password: 'Password123!' }),
    });
    assert.equal(r2.status, 201);
    createdUserIds.push((await r2.json()).data.id);

    const l2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u2Email, password: 'Password123!' }),
    });
    const cookie2 = extractSidCookie(l2);
    createdRedisKeys.push(`sess:${cookie2.slice(4)}`);

    const forbiddenRes = await fetch(`${baseUrl}/api/trips/${tripId}`, {
      headers: { Cookie: cookie2 },
    });
    assert.equal(forbiddenRes.status, 403);
    assert.equal((await forbiddenRes.json()).error.code, 'FORBIDDEN');

    const missingTripId = crypto.randomUUID();
    const notFoundRes = await fetch(`${baseUrl}/api/trips/${missingTripId}`, {
      headers: { Cookie: cookie2 },
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal((await notFoundRes.json()).error.code, 'NOT_FOUND');

    // Clean up soft-deleted trip
    await fetch(`${baseUrl}/api/trips/${tripId}`, { method: 'DELETE', headers: { Cookie: cookie1 } });
  });
});
