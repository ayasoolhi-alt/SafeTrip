const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const app = require('../../src/app');
const postgres = require('../../src/config/postgres');
const mongodb = require('../../src/config/mongodb');
const redis = require('../../src/config/redis');

let server;
let baseUrl;
const createdTripIds = [];
const cleanupEmails = [];

function extractSid(res) {
  const match = /sid=([^;]+)/.exec(res.headers.get('set-cookie') || '');
  return match ? `sid=${match[1]}` : '';
}

describe('Modules M1 & M2 (Inas): Auth, Profile & Trips', () => {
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
      const redisClient = redis.getClient();
      for (const email of cleanupEmails) {
        await redisClient.del(`rl:login:${email}`).catch(() => {});
      }
      if (createdTripIds.length > 0) {
        const db = await mongodb.connect();
        await db.collection('trip_details').deleteMany({ tripId: { $in: createdTripIds } }).catch(() => {});
        for (const id of createdTripIds) {
          await redisClient.del(`cache:trip:${id}`).catch(() => {});
        }
      }
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      await Promise.allSettled([postgres.close(), mongodb.close(), redis.close()]);
    }
  });

  it('handles register, duplicate conflict, login rate limiting, profile update, and logout', async () => {
    const email = `inas-${crypto.randomUUID()}@safetrip.test`;
    cleanupEmails.push(email);

    // Reject invalid payload on register (bad email & short password)
    const badEmailReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Inas User', email: 'not-an-email', password: 'SecretPassword1!' }),
    });
    assert.equal(badEmailReg.status, 400);

    const shortPwdReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Inas User', email, password: 'short' }),
    });
    assert.equal(shortPwdReg.status, 400);

    // Reject forged session cookie
    const forgedMe = await fetch(`${baseUrl}/api/users/me`, {
      headers: { Cookie: 'sid=non-existent-session-id' },
    });
    assert.equal(forgedMe.status, 401);

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Inas User', email, password: 'SecretPassword1!' }),
    });
    const regBody = await reg.json();
    assert.equal(reg.status, 201);
    assert.equal(regBody.data.email, email);
    assert.equal(regBody.data.passwordHash, undefined);
    assert.equal(regBody.data.password_hash, undefined);

    const dup = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dup', email: email.toUpperCase(), password: 'SecretPassword1!' }),
    });
    assert.equal(dup.status, 409);

    // Rate limiting: 5 bad attempts -> 6th blocked with 429
    for (let i = 0; i < 5; i += 1) {
      const bad = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'WrongPassword!' }),
      });
      assert.equal(bad.status, 401);
    }

    const blocked = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'SecretPassword1!' }),
    });
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, 'TOO_MANY');

    // Clear rate limit for clean login verification
    await redis.getClient().del(`rl:login:${email}`);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'SecretPassword1!' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(setCookieHeader.includes('SameSite=Strict'));
    const cookie = extractSid(loginRes);

    const meRes = await fetch(`${baseUrl}/api/users/me`, { headers: { Cookie: cookie } });
    assert.equal(meRes.status, 200);

    const updRes = await fetch(`${baseUrl}/api/users/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Inas Updated', phone: '+212600000001' }),
    });
    assert.equal(updRes.status, 200);
    const updBody = await updRes.json();
    assert.equal(updBody.data.name, 'Inas Updated');
    assert.equal(updBody.data.phone, '+212600000001');
    assert.equal(updBody.data.password_hash, undefined);

    // Clearing phone sets it to null
    const clearPhoneRes = await fetch(`${baseUrl}/api/users/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Inas Updated', phone: '' }),
    });
    assert.equal(clearPhoneRes.status, 200);
    assert.equal((await clearPhoneRes.json()).data.phone, null);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 204);

    const afterLogout = await fetch(`${baseUrl}/api/users/me`, { headers: { Cookie: cookie } });
    assert.equal(afterLogout.status, 401);
  });

  it('creates trips, validates dates, persists MongoDB trip_details, caches in Redis, and soft deletes', async () => {
    const email = `inas-trip-${crypto.randomUUID()}@safetrip.test`;
    cleanupEmails.push(email);

    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Trip Owner', email, password: 'Password123!' }),
    });
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Password123!' }),
    });
    const cookie = extractSid(login);

    const badTrip = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Bad Dates',
        destination: 'Tanger',
        startDate: '2027-08-10',
        endDate: '2027-08-05',
        budgetCents: 10000,
      }),
    });
    assert.equal(badTrip.status, 400);

    const createRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Circuit Nord',
        destination: 'Chefchaouen',
        startDate: '2027-08-01',
        endDate: '2027-08-06',
        budgetCents: 250000,
        currency: 'MAD',
        description: 'Découverte du Nord',
      }),
    });
    assert.equal(createRes.status, 201);
    const trip = (await createRes.json()).data;
    createdTripIds.push(trip.id);

    const detailsRes = await fetch(`${baseUrl}/api/trips/${trip.id}/details`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        tags: ['montagne', 'culture'],
        practicalInfo: { transport: 'CTM', hebergement: 'Riad' },
        checklist: [{ label: 'Appareil photo', done: true }],
      }),
    });
    assert.equal(detailsRes.status, 200);

    // Populate Redis cache
    const detailGet = await fetch(`${baseUrl}/api/trips/${trip.id}`, { headers: { Cookie: cookie } });
    assert.equal(detailGet.status, 200);
    const detailBody = await detailGet.json();
    assert.deepEqual(detailBody.data.details.tags, ['montagne', 'culture']);

    const cachedRaw = await redis.getClient().get(`cache:trip:${trip.id}`);
    assert.ok(cachedRaw, 'Expected cache:trip:{tripId} to exist in Redis');

    // Update trip invalidates cache
    const updTrip = await fetch(`${baseUrl}/api/trips/${trip.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Circuit Nord Modifié',
        destination: 'Chefchaouen',
        startDate: '2027-08-01',
        endDate: '2027-08-07',
        budgetCents: 280000,
        description: 'Maj',
      }),
    });
    assert.equal(updTrip.status, 200);
    const cachedAfterUpdate = await redis.getClient().get(`cache:trip:${trip.id}`);
    assert.equal(cachedAfterUpdate, null, 'Expected cache:trip:{tripId} to be invalidated');

    // Soft delete
    const delRes = await fetch(`${baseUrl}/api/trips/${trip.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 204);

    const afterDel = await fetch(`${baseUrl}/api/trips/${trip.id}`, { headers: { Cookie: cookie } });
    assert.equal(afterDel.status, 404);
  });

  it('filters trips by period/pagination and enforces OWNER-only trip edits and deletion', async () => {
    const uid = crypto.randomUUID();
    const ownerEmail = `inas-rbac-owner-${uid}@safetrip.test`;
    const memberEmail = `inas-rbac-member-${uid}@safetrip.test`;
    cleanupEmails.push(ownerEmail, memberEmail);

    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Owner RBAC', email: ownerEmail, password: 'Password123!' }),
    });
    const ownerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: 'Password123!' }),
    });
    const ownerCookie = extractSid(ownerLogin);

    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Member RBAC', email: memberEmail, password: 'Password123!' }),
    });
    const memberLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: memberEmail, password: 'Password123!' }),
    });
    const memberCookie = extractSid(memberLogin);

    const futureRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        title: 'Voyage Futur',
        destination: 'Fès',
        startDate: '2028-04-01',
        endDate: '2028-04-05',
        budgetCents: 150000,
      }),
    });
    assert.equal(futureRes.status, 201);
    const futureTrip = (await futureRes.json()).data;
    createdTripIds.push(futureTrip.id);

    const pastRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        title: 'Voyage Passé',
        destination: 'Meknès',
        startDate: '2024-03-01',
        endDate: '2024-03-04',
        budgetCents: 90000,
      }),
    });
    assert.equal(pastRes.status, 201);
    const pastTrip = (await pastRes.json()).data;
    createdTripIds.push(pastTrip.id);

    // Period filtering & invalid period
    const badPeriod = await fetch(`${baseUrl}/api/trips?period=invalid`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(badPeriod.status, 400);

    const upcomingRes = await fetch(`${baseUrl}/api/trips?period=upcoming&page=1&limit=50`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(upcomingRes.status, 200);
    const upcomingIds = (await upcomingRes.json()).data.map((t) => t.id);
    assert.ok(upcomingIds.includes(futureTrip.id));
    assert.ok(!upcomingIds.includes(pastTrip.id));

    const pastListRes = await fetch(`${baseUrl}/api/trips?period=past&page=1&limit=50`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(pastListRes.status, 200);
    const pastIds = (await pastListRes.json()).data.map((t) => t.id);
    assert.ok(pastIds.includes(pastTrip.id));
    assert.ok(!pastIds.includes(futureTrip.id));

    const pagedRes = await fetch(`${baseUrl}/api/trips?page=1&limit=1`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(pagedRes.status, 200);
    const pagedBody = await pagedRes.json();
    assert.equal(pagedBody.data.length, 1);
    assert.equal(pagedBody.page, 1);
    assert.equal(pagedBody.total, 2);

    // Warm cache then check PUT /details invalidates cache:trip:{tripId}
    await fetch(`${baseUrl}/api/trips/${futureTrip.id}`, { headers: { Cookie: ownerCookie } });
    assert.ok(await redis.getClient().get(`cache:trip:${futureTrip.id}`));
    const putDetailsRes = await fetch(`${baseUrl}/api/trips/${futureTrip.id}/details`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ tags: ['patrimoine'], practicalInfo: { bus: 'Supratours' }, checklist: [] }),
    });
    assert.equal(putDetailsRes.status, 200);
    assert.equal(await redis.getClient().get(`cache:trip:${futureTrip.id}`), null);

    // Invite member & accept -> MEMBER can read trip, cannot update trip, details, or delete trip
    const inv = await fetch(`${baseUrl}/api/trips/${futureTrip.id}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ email: memberEmail, ttlHours: 1 }),
    });
    const code = (await inv.json()).data.code;
    const acc = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({ code }),
    });
    assert.equal(acc.status, 200);

    const memberGet = await fetch(`${baseUrl}/api/trips/${futureTrip.id}`, { headers: { Cookie: memberCookie } });
    assert.equal(memberGet.status, 200);

    const memberPut = await fetch(`${baseUrl}/api/trips/${futureTrip.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({
        title: 'Tentative Membre',
        destination: 'Fès',
        startDate: '2028-04-01',
        endDate: '2028-04-05',
        budgetCents: 150000,
      }),
    });
    assert.equal(memberPut.status, 403);

    const memberDetails = await fetch(`${baseUrl}/api/trips/${futureTrip.id}/details`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberCookie },
      body: JSON.stringify({ tags: ['x'], practicalInfo: {}, checklist: [] }),
    });
    assert.equal(memberDetails.status, 403);

    const memberDel = await fetch(`${baseUrl}/api/trips/${futureTrip.id}`, {
      method: 'DELETE',
      headers: { Cookie: memberCookie },
    });
    assert.equal(memberDel.status, 403);

    // Cleanup test trips
    await fetch(`${baseUrl}/api/trips/${futureTrip.id}`, { method: 'DELETE', headers: { Cookie: ownerCookie } });
    await fetch(`${baseUrl}/api/trips/${pastTrip.id}`, { method: 'DELETE', headers: { Cookie: ownerCookie } });
  });
});
