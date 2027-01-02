const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const app = require('../../src/app');
const postgres = require('../../src/config/postgres');
const mongodb = require('../../src/config/mongodb');
const redis = require('../../src/config/redis');
const { computeEqualShares, resolveSplitShares } = require('../../src/modules/finance/split.service');

let server;
let baseUrl;
const createdTripIds = [];
const cleanupEmails = [];
const cleanupSidTokens = [];

function extractSid(res) {
  const match = /sid=([^;]+)/.exec(res.headers.get('set-cookie') || '');
  if (!match) return '';
  cleanupSidTokens.push(match[1]);
  return `sid=${match[1]}`;
}

async function registerAndLogin(name) {
  const email = `malak-m5-${crypto.randomUUID()}@safetrip.test`;
  const password = 'Password123!';
  cleanupEmails.push(email);
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      email,
      password,
    }),
  });
  assert.equal(regRes.status, 201, `Register failed for ${name}`);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
    }),
  });
  assert.equal(loginRes.status, 200, `Login failed for ${name}`);
  const body = await loginRes.json();
  return {
    id: body.data.id,
    name: body.data.name,
    email: body.data.email,
    sid: extractSid(loginRes),
  };
}

async function createTrip(sid, overrides = {}) {
  const res = await fetch(`${baseUrl}/api/trips`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sid },
    body: JSON.stringify({
      title: 'Voyage M5 Test',
      destination: 'Marrakech',
      startDate: '2026-08-01',
      endDate: '2026-08-10',
      budgetCents: 100000,
      currency: 'MAD',
      ...overrides,
    }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  createdTripIds.push(body.data.id);
  return body.data;
}

async function inviteAndAccept(ownerSid, tripId, inviteeUser) {
  const invRes = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: ownerSid },
    body: JSON.stringify({ email: inviteeUser.email, ttlHours: 24 }),
  });
  assert.equal(invRes.status, 201);
  const invBody = await invRes.json();

  const accRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: inviteeUser.sid },
    body: JSON.stringify({ code: invBody.data.code }),
  });
  assert.equal(accRes.status, 200);
}

describe('Module M5 (Malak): Dépenses, Répartition & Budget', () => {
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
      const redisClient = redis.getClient();

      if (createdTripIds.length > 0) {
        await pool.query(
          'UPDATE expenses SET deleted_at = NOW() WHERE trip_id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [createdTripIds]
        ).catch(() => {});
        await pool.query(
          'UPDATE trips SET deleted_at = NOW() WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [createdTripIds]
        ).catch(() => {});
        for (const id of createdTripIds) {
          await redisClient.del(`cache:trip:${id}`, `cache:balances:${id}`).catch(() => {});
        }
      }
      for (const token of cleanupSidTokens) {
        await redisClient.del(`sess:${token}`).catch(() => {});
      }
      for (const email of cleanupEmails) {
        await redisClient.del(`rl:login:${email}`).catch(() => {});
      }
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      await Promise.allSettled([postgres.close(), mongodb.close(), redis.close()]);
    }
  });

  it('computes equal splits deterministically by sorted userId ASC and rejects invalid custom splits', () => {
    const idC = 'cccccccc-0000-4000-8000-000000000003';
    const idA = 'aaaaaaaa-0000-4000-8000-000000000001';
    const idB = 'bbbbbbbb-0000-4000-8000-000000000002';

    const shares1000 = computeEqualShares(1000, [idC, idA, idB]);
    assert.deepEqual(shares1000, [
      { userId: idA, shareCents: 334 },
      { userId: idB, shareCents: 333 },
      { userId: idC, shareCents: 333 },
    ]);

    const shares1001 = computeEqualShares(1001, [idC, idB, idA]);
    assert.deepEqual(shares1001, [
      { userId: idA, shareCents: 334 },
      { userId: idB, shareCents: 334 },
      { userId: idC, shareCents: 333 },
    ]);

    assert.throws(() => {
      resolveSplitShares({
        amountCents: 500,
        splitType: 'CUSTOM',
        shares: [
          { userId: idA, shareCents: 200 },
          { userId: idB, shareCents: 200 },
        ],
        sortedActiveMemberIds: [idA, idB, idC],
      });
    }, /somme des parts/i);

    assert.throws(() => {
      resolveSplitShares({
        amountCents: 500,
        splitType: 'CUSTOM',
        shares: [
          { userId: idA, shareCents: 500 },
          { userId: idA, shareCents: 0 },
        ],
        sortedActiveMemberIds: [idA, idB, idC],
      });
    }, /deux fois/i);
  });

  it('validates equal/custom splits, 3-person balances sum=0, summary, pagination, and Redis cache TTL/invalidation', async () => {
    const alice = await registerAndLogin('Alice M5');
    const bob = await registerAndLogin('Bob M5');
    const chloe = await registerAndLogin('Chloe M5');
    const trip = await createTrip(alice.sid, { budgetCents: 20000 });

    await inviteAndAccept(alice.sid, trip.id, bob);
    await inviteAndAccept(alice.sid, trip.id, chloe);

    const sortedUsers = [alice, bob, chloe].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    // Cache key must be absent before first summary/balances request
    const redisClient = redis.getClient();
    const cacheKey = `cache:balances:${trip.id}`;
    assert.equal(await redisClient.get(cacheKey), null);

    // 1. EQUAL expense of 1000 cents paid by Alice -> remainder 1 cent goes to sortedUsers[0]
    const exp1Res = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        label: 'Dîner de bienvenue',
        category: 'Restauration',
        amountCents: 1000,
        paidBy: alice.id,
        date: '2026-08-02',
        splitType: 'EQUAL',
      }),
    });
    assert.equal(exp1Res.status, 201);
    const exp1 = (await exp1Res.json()).data;
    assert.equal(exp1.shares.length, 3);
    assert.equal(exp1.shares.reduce((sum, s) => sum + s.shareCents, 0), 1000);
    assert.deepEqual(
      exp1.shares.map((s) => ({ userId: s.userId, shareCents: s.shareCents })),
      [
        { userId: sortedUsers[0].id, shareCents: 334 },
        { userId: sortedUsers[1].id, shareCents: 333 },
        { userId: sortedUsers[2].id, shareCents: 333 },
      ]
    );

    // Warm cache before second expense to verify POST invalidation
    assert.equal((await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, { headers: { Cookie: alice.sid } })).status, 200);
    assert.ok(await redisClient.get(cacheKey), 'Expected GET balances to warm cache before POST');

    // 2. CUSTOM expense of 1500 cents paid by Bob (includes a 0-cent share for Chloe)
    const exp2Res = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid },
      body: JSON.stringify({
        label: 'Taxi aéroport',
        category: 'Transport',
        amountCents: 1500,
        paidBy: bob.id,
        date: '2026-08-03',
        splitType: 'CUSTOM',
        shares: [
          { userId: alice.id, shareCents: 1000 },
          { userId: bob.id, shareCents: 500 },
          { userId: chloe.id, shareCents: 0 },
        ],
      }),
    });
    assert.equal(exp2Res.status, 201);
    assert.equal(await redisClient.get(cacheKey), null, 'Expected POST expense to invalidate Redis balances cache');
    const exp2 = (await exp2Res.json()).data;
    assert.equal(exp2.shares.reduce((sum, s) => sum + s.shareCents, 0), 1500);

    // 3. Invalid payloads rejected cleanly (400 VALIDATION) without changing DB state
    const badPayloads = [
      { label: 'Zero', category: 'Autre', amountCents: 0, paidBy: alice.id, date: '2026-08-03' },
      { label: 'Float', category: 'Autre', amountCents: 12.5, paidBy: alice.id, date: '2026-08-03' },
      {
        label: 'Mauvaise somme',
        category: 'Autre',
        amountCents: 900,
        paidBy: alice.id,
        date: '2026-08-03',
        splitType: 'CUSTOM',
        shares: [
          { userId: alice.id, shareCents: 500 },
          { userId: bob.id, shareCents: 300 },
        ],
      },
      {
        label: 'Part négative',
        category: 'Autre',
        amountCents: 900,
        paidBy: alice.id,
        date: '2026-08-03',
        splitType: 'CUSTOM',
        shares: [
          { userId: alice.id, shareCents: -100 },
          { userId: bob.id, shareCents: 1000 },
        ],
      },
      {
        label: 'Doublon participant',
        category: 'Autre',
        amountCents: 900,
        paidBy: alice.id,
        date: '2026-08-03',
        splitType: 'CUSTOM',
        shares: [
          { userId: alice.id, shareCents: 450 },
          { userId: alice.id, shareCents: 450 },
        ],
      },
      {
        label: 'Payeur hors voyage',
        category: 'Autre',
        amountCents: 500,
        paidBy: crypto.randomUUID(),
        date: '2026-08-03',
        splitType: 'EQUAL',
      },
      {
        label: 'Ambigu EQUAL+shares',
        category: 'Autre',
        amountCents: 500,
        paidBy: alice.id,
        date: '2026-08-03',
        splitType: 'EQUAL',
        shares: [{ userId: alice.id, shareCents: 500 }],
      },
    ];

    for (const payload of badPayloads) {
      const badRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
        body: JSON.stringify(payload),
      });
      assert.equal(badRes.status, 400, `Expected 400 for invalid payload: ${payload.label}`);
      const badBody = await badRes.json();
      assert.equal(badBody.error.code, 'VALIDATION');
    }

    // 4. Filter by category & pagination
    const listAllRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses?page=1&limit=1`, {
      headers: { Cookie: chloe.sid },
    });
    assert.equal(listAllRes.status, 200);
    const listAllBody = await listAllRes.json();
    assert.equal(listAllBody.page, 1);
    assert.equal(listAllBody.total, 2);
    assert.equal(listAllBody.data.length, 1);
    assert.equal(listAllBody.data[0].id, exp2.id); // Sorted date DESC -> 2026-08-03 first

    const listCatRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses?category=transport`, {
      headers: { Cookie: chloe.sid },
    });
    assert.equal(listCatRes.status, 200);
    const listCatBody = await listCatRes.json();
    assert.equal(listCatBody.total, 1);
    assert.equal(listCatBody.data[0].id, exp2.id);

    // 5. Detail endpoint returns expense + shares
    const detailRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses/${exp1.id}`, {
      headers: { Cookie: bob.sid },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.data.shares.length, 3);

    // 6. Balances computation + SUM(netCents) === 0 + Redis cache created with TTL <= 120s
    const balancesRes = await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, {
      headers: { Cookie: bob.sid },
    });
    assert.equal(balancesRes.status, 200);
    const balances = (await balancesRes.json()).data;
    assert.equal(balances.length, 3);

    const expectedShareExp1 = new Map(exp1.shares.map((s) => [s.userId, s.shareCents]));
    const aliceBal = balances.find((b) => b.userId === alice.id);
    const bobBal = balances.find((b) => b.userId === bob.id);
    const chloeBal = balances.find((b) => b.userId === chloe.id);

    assert.equal(aliceBal.paidCents, 1000);
    assert.equal(aliceBal.shareCents, expectedShareExp1.get(alice.id) + 1000);
    assert.equal(aliceBal.sentPaymentsCents, 0);
    assert.equal(aliceBal.receivedPaymentsCents, 0);
    assert.equal(aliceBal.netCents, aliceBal.paidCents - aliceBal.shareCents);

    assert.equal(bobBal.paidCents, 1500);
    assert.equal(bobBal.shareCents, expectedShareExp1.get(bob.id) + 500);
    assert.equal(bobBal.netCents, bobBal.paidCents - bobBal.shareCents);

    assert.equal(chloeBal.paidCents, 0);
    assert.equal(chloeBal.shareCents, expectedShareExp1.get(chloe.id));
    assert.equal(chloeBal.netCents, -chloeBal.shareCents);

    assert.equal(balances.reduce((sum, b) => sum + b.netCents, 0), 0);

    // Redis cache populated with TTL 1..120
    const rawCached = await redisClient.get(cacheKey);
    assert.ok(rawCached, 'Expected Redis cache key cache:balances:{tripId} to exist');
    const ttl = await redisClient.ttl(cacheKey);
    assert.ok(ttl >= 1 && ttl <= 120, `Expected TTL in [1..120], got ${ttl}`);

    // 7. Summary endpoint verifies budget, spent, remaining, and byCategory
    const summaryRes = await fetch(`${baseUrl}/api/trips/${trip.id}/summary`, {
      headers: { Cookie: alice.sid },
    });
    assert.equal(summaryRes.status, 200);
    const summary = (await summaryRes.json()).data;
    assert.equal(summary.budgetCents, 20000);
    assert.equal(summary.spentCents, 2500);
    assert.equal(summary.remainingCents, 17500);
    assert.equal(summary.expenseCount, 2);
    assert.deepEqual(summary.byCategory, [
      { category: 'Transport', totalCents: 1500, count: 1 },
      { category: 'Restauration', totalCents: 1000, count: 1 },
    ]);

    // 8. Editing budget via PUT /trips/:tripId reflects live in /summary even when cache:balances exists
    const updTripRes = await fetch(`${baseUrl}/api/trips/${trip.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        title: trip.title,
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        budgetCents: 30000,
        currency: trip.currency,
      }),
    });
    assert.equal(updTripRes.status, 200);
    const summaryAfterBudgetRes = await fetch(`${baseUrl}/api/trips/${trip.id}/summary`, {
      headers: { Cookie: bob.sid },
    });
    const summaryAfterBudget = (await summaryAfterBudgetRes.json()).data;
    assert.equal(summaryAfterBudget.budgetCents, 30000);
    assert.equal(summaryAfterBudget.remainingCents, 27500);

    // 9. Modifying an expense invalidates cache:balances:{tripId} and recomputes totals/shares
    const putExpRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses/${exp2.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid },
      body: JSON.stringify({
        label: 'Taxi + Péage',
        category: 'Transport',
        amountCents: 1800,
        paidBy: bob.id,
        date: '2026-08-03',
        splitType: 'CUSTOM',
        shares: [
          { userId: alice.id, shareCents: 600 },
          { userId: bob.id, shareCents: 600 },
          { userId: chloe.id, shareCents: 600 },
        ],
      }),
    });
    assert.equal(putExpRes.status, 200);
    assert.equal(await redisClient.get(cacheKey), null, 'Expected PUT expense to invalidate Redis balances cache');

    const balancesAfterPut = (await (await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    assert.equal(balancesAfterPut.reduce((sum, b) => sum + b.netCents, 0), 0);
    assert.ok(await redisClient.get(cacheKey), 'Expected GET balances to repopulate Redis cache');
  });

  it('enforces author/OWNER RBAC, soft delete, rollback on failed updates, LEFT member safety, and trip isolation', async () => {
    const alice = await registerAndLogin('Alice RBAC');
    const bob = await registerAndLogin('Bob RBAC');
    const chloe = await registerAndLogin('Chloe RBAC');
    const outsider = await registerAndLogin('Outsider');

    const tripA = await createTrip(alice.sid, { title: 'Trip A' });
    const tripB = await createTrip(alice.sid, { title: 'Trip B' });

    await inviteAndAccept(alice.sid, tripA.id, bob);
    await inviteAndAccept(alice.sid, tripA.id, chloe);
    await inviteAndAccept(alice.sid, tripB.id, bob);

    // Bob (MEMBER) creates expense in Trip A
    const createRes = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid },
      body: JSON.stringify({
        label: 'Courses communes',
        category: 'Courses',
        amountCents: 900,
        paidBy: bob.id,
        date: '2026-08-04',
        splitType: 'EQUAL',
      }),
    });
    assert.equal(createRes.status, 201);
    const expenseA = (await createRes.json()).data;

    // Warm Redis cache
    await fetch(`${baseUrl}/api/trips/${tripA.id}/balances`, { headers: { Cookie: alice.sid } });
    const redisClient = redis.getClient();
    const cacheKeyA = `cache:balances:${tripA.id}`;
    assert.ok(await redisClient.get(cacheKeyA));

    // Outsider denied (403) on all Trip A finance routes
    for (const url of [
      `/api/trips/${tripA.id}/expenses`,
      `/api/trips/${tripA.id}/expenses/${expenseA.id}`,
      `/api/trips/${tripA.id}/summary`,
      `/api/trips/${tripA.id}/balances`,
    ]) {
      const outRes = await fetch(`${baseUrl}${url}`, { headers: { Cookie: outsider.sid } });
      assert.equal(outRes.status, 403);
    }

    // Cross-trip isolation: Bob IS a member of Trip B, yet cannot access Trip A's expense via Trip B
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${tripB.id}/expenses/${expenseA.id}`, { headers: { Cookie: bob.sid } })).status,
      404
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${tripB.id}/expenses`, { headers: { Cookie: bob.sid } })).status,
      200
    );
    assert.equal(
      (await (await fetch(`${baseUrl}/api/trips/${tripB.id}/expenses`, { headers: { Cookie: bob.sid } })).json()).total,
      0
    );

    // Non-author MEMBER (Chloe) gets 403 on PUT (even partial body) and DELETE
    const chloePutPartial = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: chloe.sid },
      body: JSON.stringify({ label: 'Tentative' }),
    });
    assert.equal(chloePutPartial.status, 403);
    assert.equal((await chloePutPartial.json()).error.code, 'FORBIDDEN');

    const chloeDel = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      method: 'DELETE',
      headers: { Cookie: chloe.sid },
    });
    assert.equal(chloeDel.status, 403);

    // Failed PUT rolls back without wiping existing shares
    const badPut = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid },
      body: JSON.stringify({
        label: 'Rollback test',
        category: 'Courses',
        amountCents: 900,
        paidBy: bob.id,
        date: '2026-08-04',
        splitType: 'CUSTOM',
        shares: [{ userId: bob.id, shareCents: 500 }],
      }),
    });
    assert.equal(badPut.status, 400);
    const unchangedDetail = (await (await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    assert.equal(unchangedDetail.label, 'Courses communes');
    assert.equal(unchangedDetail.shares.length, 3);

    // Remove Chloe (status = LEFT) -> cannot be used in new paidBy/shares, yet historical balance sum stays 0
    const removeRes = await fetch(`${baseUrl}/api/trips/${tripA.id}/members/${chloe.id}`, {
      method: 'DELETE',
      headers: { Cookie: alice.sid },
    });
    assert.equal(removeRes.status, 204);

    const useLeftMemberRes = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        label: 'Exclu LEFT',
        category: 'Autre',
        amountCents: 300,
        paidBy: chloe.id,
        date: '2026-08-05',
        splitType: 'EQUAL',
      }),
    });
    assert.equal(useLeftMemberRes.status, 400);

    const balWithLeft = (await (await fetch(`${baseUrl}/api/trips/${tripA.id}/balances`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    assert.equal(balWithLeft.reduce((sum, b) => sum + b.netCents, 0), 0);

    // OWNER (Alice) CAN edit and soft-delete Bob's expense
    const ownerPut = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        label: 'Courses ajustées par OWNER',
        category: 'Courses',
        amountCents: 1000,
        paidBy: alice.id,
        date: '2026-08-04',
        splitType: 'EQUAL',
      }),
    });
    assert.equal(ownerPut.status, 200);
    const updatedByOwner = (await ownerPut.json()).data;
    assert.equal(updatedByOwner.shares.length, 2); // Only ACTIVE members Alice and Bob

    // Warm cache then soft delete as OWNER -> cache invalidated and row soft deleted in PG
    await fetch(`${baseUrl}/api/trips/${tripA.id}/balances`, { headers: { Cookie: alice.sid } });
    assert.ok(await redisClient.get(cacheKeyA));

    const ownerDel = await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, {
      method: 'DELETE',
      headers: { Cookie: alice.sid },
    });
    assert.equal(ownerDel.status, 204);
    assert.equal(await redisClient.get(cacheKeyA), null);

    // Subsequent GET/PUT/DELETE return 404 NOT_FOUND
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, { headers: { Cookie: alice.sid } })).status,
      404
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${tripA.id}/expenses/${expenseA.id}`, { method: 'DELETE', headers: { Cookie: alice.sid } })).status,
      404
    );

    // Physical row remains in PostgreSQL with deleted_at IS NOT NULL (soft delete)
    const pgRow = await postgres.getPool().query(
      'SELECT deleted_at FROM expenses WHERE id = $1',
      [expenseA.id]
    );
    assert.equal(pgRow.rows.length, 1);
    assert.ok(pgRow.rows[0].deleted_at !== null);

    // Summary shows 0 spent and balances sum remains 0
    const summaryZero = (await (await fetch(`${baseUrl}/api/trips/${tripA.id}/summary`, {
      headers: { Cookie: bob.sid },
    })).json()).data;
    assert.equal(summaryZero.spentCents, 0);
    assert.equal(summaryZero.expenseCount, 0);

    const balancesZero = (await (await fetch(`${baseUrl}/api/trips/${tripA.id}/balances`, {
      headers: { Cookie: bob.sid },
    })).json()).data;
    assert.equal(balancesZero.reduce((sum, b) => sum + b.netCents, 0), 0);
  });
});
