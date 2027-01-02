const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const app = require('../../src/app');
const postgres = require('../../src/config/postgres');
const mongodb = require('../../src/config/mongodb');
const redis = require('../../src/config/redis');
const journalService = require('../../src/modules/finance/journal.service');
const { replayOutbox } = require('../../../scripts/replay-outbox');

const execFileAsync = promisify(execFile);

let server;
let baseUrl;
const createdTripIds = [];
const cleanupEmails = [];
const cleanupSidTokens = [];
const cleanupIdemKeys = [];

function extractSid(res) {
  const match = /sid=([^;]+)/.exec(res.headers.get('set-cookie') || '');
  if (!match) return '';
  cleanupSidTokens.push(match[1]);
  return `sid=${match[1]}`;
}

async function registerAndLogin(name) {
  const email = `malak-m6-${crypto.randomUUID()}@safetrip.test`;
  const password = 'Password123!';
  cleanupEmails.push(email);

  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(regRes.status, 201, `Register failed for ${name}`);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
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
      title: 'Voyage M6 Test',
      destination: 'Fès',
      startDate: '2026-09-01',
      endDate: '2026-09-10',
      budgetCents: 150000,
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

function trackIdem(userId, key) {
  cleanupIdemKeys.push(`idem:${userId}:${key}`);
  return key;
}

describe('Module M6 (Malak): Paiements, Remboursements, Idempotence & Outbox', () => {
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
          'UPDATE payments SET cancelled_at = NOW() WHERE trip_id = ANY($1::uuid[]) AND cancelled_at IS NULL',
          [createdTripIds]
        ).catch(() => {});
        await pool.query(
          'UPDATE expenses SET deleted_at = NOW() WHERE trip_id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [createdTripIds]
        ).catch(() => {});
        await pool.query(
          'UPDATE trips SET deleted_at = NOW() WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [createdTripIds]
        ).catch(() => {});

        const db = await mongodb.connect().catch(() => null);
        if (db) {
          await db.collection('finance_journal').deleteMany({ tripId: { $in: createdTripIds } }).catch(() => {});
        }
        for (const id of createdTripIds) {
          await redisClient.del(`cache:trip:${id}`, `cache:balances:${id}`).catch(() => {});
        }
      }

      if (cleanupIdemKeys.length > 0) {
        await redisClient.del(...cleanupIdemKeys).catch(() => {});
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

  it('handles valid payments/reimbursements, validations, debt ceiling (409), RBAC cancellation, and balance invariant sum=0', async () => {
    const alice = await registerAndLogin('Alice Pay');
    const bob = await registerAndLogin('Bob Pay');
    const chloe = await registerAndLogin('Chloe Pay');
    const outsider = await registerAndLogin('Outsider Pay');
    const trip = await createTrip(alice.sid);

    await inviteAndAccept(alice.sid, trip.id, bob);
    await inviteAndAccept(alice.sid, trip.id, chloe);

    // Alice pays 9000 MAD cents split equally (3000 each): Alice +6000, Bob -3000, Chloe -3000
    const expRes = await fetch(`${baseUrl}/api/trips/${trip.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        label: 'Hébergement riad',
        category: 'Hébergement',
        amountCents: 9000,
        paidBy: alice.id,
        date: '2026-09-02',
        splitType: 'EQUAL',
      }),
    });
    assert.equal(expRes.status, 201);

    // Validation failures (400 / 403): missing Idempotency-Key, bad amount, same user, bad type, outsider/LEFT recipient
    const missingIdem = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid },
      body: JSON.stringify({ toUserId: alice.id, amountCents: 1000, type: 'PAYMENT' }),
    });
    assert.equal(missingIdem.status, 400);

    for (const [label, body, key] of [
      ['Montant zéro', { toUserId: alice.id, amountCents: 0, type: 'PAYMENT' }, 'bad-0'],
      ['Montant négatif', { toUserId: alice.id, amountCents: -50, type: 'PAYMENT' }, 'bad-neg'],
      ['Montant décimal', { toUserId: alice.id, amountCents: 12.5, type: 'PAYMENT' }, 'bad-dec'],
      ['Type invalide', { toUserId: alice.id, amountCents: 100, type: 'TRANSFER' }, 'bad-type'],
      ['Même utilisateur', { toUserId: bob.id, amountCents: 100, type: 'PAYMENT' }, 'bad-self'],
      ['Destinataire hors voyage', { toUserId: outsider.id, amountCents: 100, type: 'PAYMENT' }, 'bad-out'],
      ['Destinataire inconnu', { toUserId: crypto.randomUUID(), amountCents: 100, type: 'PAYMENT' }, 'bad-unk'],
    ]) {
      const idemKey = trackIdem(bob.id, `${label}-${key}-${crypto.randomUUID()}`);
      const res = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: bob.sid,
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, `Expected 400 for ${label}`);
      // Failed pre-commit request must release Redis PENDING reservation
      assert.equal(await redis.getClient().get(`idem:${bob.id}:${idemKey}`), null);
    }

    // Outsider denied (403)
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, { headers: { Cookie: outsider.sid } })).status,
      403
    );

    // 1. Valid REIMBURSEMENT exceeding Bob's debt (3500 > 3000) -> 409 CONFLICT, Redis PENDING key released
    const overDebtKey = trackIdem(bob.id, `over-${crypto.randomUUID()}`);
    const overDebtRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bob.sid,
        'Idempotency-Key': overDebtKey,
      },
      body: JSON.stringify({
        toUserId: alice.id,
        amountCents: 3500,
        type: 'REIMBURSEMENT',
        note: 'Trop perçu',
      }),
    });
    assert.equal(overDebtRes.status, 409);
    assert.equal((await overDebtRes.json()).error.code, 'CONFLICT');
    assert.equal(await redis.getClient().get(`idem:${bob.id}:${overDebtKey}`), null);

    // Warm Redis balances cache before payment to verify PostgreSQL source-of-truth check + cache invalidation
    await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, { headers: { Cookie: alice.sid } });
    assert.ok(await redis.getClient().get(`cache:balances:${trip.id}`));

    // 2. Valid REIMBURSEMENT within debt (Bob sends 2000 to Alice) -> 201
    const p1Key = trackIdem(bob.id, `p1-${crypto.randomUUID()}`);
    const p1Res = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bob.sid,
        'Idempotency-Key': p1Key,
      },
      body: JSON.stringify({
        toUserId: alice.id,
        amountCents: 2000,
        type: 'REIMBURSEMENT',
        note: 'Première tranche',
      }),
    });
    assert.equal(p1Res.status, 201);
    const p1 = (await p1Res.json()).data;
    assert.equal(p1.fromUserId, bob.id);
    assert.equal(p1.toUserId, alice.id);
    assert.equal(p1.amountCents, 2000);
    assert.equal(p1.type, 'REIMBURSEMENT');
    assert.equal(await redis.getClient().get(`cache:balances:${trip.id}`), null);

    // Verify balances: Alice +4000 (received 2000), Bob -1000 (sent 2000), Chloe -3000 -> sum=0
    const bal1 = (await (await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    const aliceB1 = bal1.find((b) => b.userId === alice.id);
    const bobB1 = bal1.find((b) => b.userId === bob.id);
    assert.equal(aliceB1.receivedPaymentsCents, 2000);
    assert.equal(aliceB1.netCents, 4000);
    assert.equal(bobB1.sentPaymentsCents, 2000);
    assert.equal(bobB1.netCents, -1000);
    assert.equal(bal1.reduce((acc, b) => acc + b.netCents, 0), 0);

    // 3. Valid PAYMENT (advance between members, not capped by debt) Chloe -> Alice 500
    const p2Key = trackIdem(chloe.id, `p2-${crypto.randomUUID()}`);
    const p2Res = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: chloe.sid,
        'Idempotency-Key': p2Key,
      },
      body: JSON.stringify({
        toUserId: alice.id,
        amountCents: 500,
        type: 'PAYMENT',
        note: 'Avance excursions',
      }),
    });
    assert.equal(p2Res.status, 201);
    const p2 = (await p2Res.json()).data;

    // 4. Another MEMBER (Chloe) cannot cancel Bob's payment (403 FORBIDDEN)
    const chloeCancelP1 = await fetch(`${baseUrl}/api/trips/${trip.id}/payments/${p1.id}`, {
      method: 'DELETE',
      headers: { Cookie: chloe.sid },
    });
    assert.equal(chloeCancelP1.status, 403);

    // 5. Sender (Bob) CAN cancel own payment (204), restoring debt to 3000; subsequent DELETE -> 404
    const bobCancelP1 = await fetch(`${baseUrl}/api/trips/${trip.id}/payments/${p1.id}`, {
      method: 'DELETE',
      headers: { Cookie: bob.sid },
    });
    assert.equal(bobCancelP1.status, 204);
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${trip.id}/payments/${p1.id}`, {
        method: 'DELETE',
        headers: { Cookie: alice.sid },
      })).status,
      404
    );

    const balAfterCancel = (await (await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    assert.equal(balAfterCancel.find((b) => b.userId === bob.id).netCents, -3000);
    assert.equal(balAfterCancel.reduce((acc, b) => acc + b.netCents, 0), 0);

    // 6. OWNER (Alice) CAN cancel Chloe's payment p2 (204)
    const ownerCancelP2 = await fetch(`${baseUrl}/api/trips/${trip.id}/payments/${p2.id}`, {
      method: 'DELETE',
      headers: { Cookie: alice.sid },
    });
    assert.equal(ownerCancelP2.status, 204);

    // 7. LEFT member rejection: remove Chloe -> payment to Chloe rejected (400 VALIDATION)
    assert.equal(
      (await fetch(`${baseUrl}/api/trips/${trip.id}/members/${chloe.id}`, {
        method: 'DELETE',
        headers: { Cookie: alice.sid },
      })).status,
      204
    );
    const payLeftRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: bob.sid,
        'Idempotency-Key': trackIdem(bob.id, `left-${crypto.randomUUID()}`),
      },
      body: JSON.stringify({ toUserId: chloe.id, amountCents: 100, type: 'PAYMENT' }),
    });
    assert.equal(payLeftRes.status, 400);

    // GET /payments only returns active non-cancelled payments (now 0)
    const listPayBody = await (await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      headers: { Cookie: alice.sid },
    })).json();
    assert.equal(listPayBody.total, 0);
  });

  it('enforces idempotency (same key replay, payload conflict 409, concurrent identical requests, and concurrent debt lock)', async () => {
    const alice = await registerAndLogin('Alice Idem');
    const bob = await registerAndLogin('Bob Idem');
    const trip = await createTrip(alice.sid);
    await inviteAndAccept(alice.sid, trip.id, bob);

    // Alice pays 6000 split equally -> Bob owes 3000 to Alice
    await fetch(`${baseUrl}/api/trips/${trip.id}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid },
      body: JSON.stringify({
        label: 'Transport',
        category: 'Transport',
        amountCents: 6000,
        paidBy: alice.id,
        date: '2026-09-03',
        splitType: 'EQUAL',
      }),
    });

    // 1. Same Idempotency-Key + same payload returns exact same payment; TTL <= 600s
    const k1 = trackIdem(bob.id, `same-${crypto.randomUUID()}`);
    const payload = {
      toUserId: alice.id,
      amountCents: 1000,
      type: 'REIMBURSEMENT',
      note: 'Acompte',
    };

    const r1 = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': k1 },
      body: JSON.stringify(payload),
    });
    assert.equal(r1.status, 201);
    const p1 = (await r1.json()).data;

    const idemTtl = await redis.getClient().ttl(`idem:${bob.id}:${k1}`);
    assert.ok(idemTtl >= 1 && idemTtl <= 600, `Expected idempotency TTL in [1..600], got ${idemTtl}`);

    const r2 = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': k1 },
      body: JSON.stringify(payload),
    });
    assert.equal(r2.status, 201);
    const p2 = (await r2.json()).data;
    assert.equal(p2.id, p1.id);

    // 2. Same Idempotency-Key + different payload -> 409 CONFLICT
    const conflictRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': k1 },
      body: JSON.stringify({ ...payload, amountCents: 1200 }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal((await conflictRes.json()).error.code, 'CONFLICT');

    // 3. Two concurrent POSTs with the exact same Idempotency-Key -> single payment created, identical ID returned
    const concurrentKey = trackIdem(bob.id, `conc-${crypto.randomUUID()}`);
    const concurrentPayload = {
      toUserId: alice.id,
      amountCents: 500,
      type: 'REIMBURSEMENT',
      note: 'Double clic',
    };

    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': concurrentKey },
        body: JSON.stringify(concurrentPayload),
      }),
      fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': concurrentKey },
        body: JSON.stringify(concurrentPayload),
      }),
    ]);
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);
    const bodyC1 = (await c1.json()).data;
    const bodyC2 = (await c2.json()).data;
    assert.equal(bodyC1.id, bodyC2.id);

    // Verify in PG only 2 payments exist so far (1000 + 500), so remaining debt is 1500
    const pgPaymentsCount = await postgres.getPool().query(
      'SELECT COUNT(*)::INTEGER AS cnt FROM payments WHERE trip_id = $1 AND cancelled_at IS NULL',
      [trip.id]
    );
    assert.equal(pgPaymentsCount.rows[0].cnt, 2);

    // 4. Two concurrent REIMBURSEMENTs of 1000 with DIFFERENT keys when debt is 1500 -> one 201, one 409 via pg_advisory_xact_lock
    const kRaceA = trackIdem(bob.id, `race-a-${crypto.randomUUID()}`);
    const kRaceB = trackIdem(bob.id, `race-b-${crypto.randomUUID()}`);
    const [race1, race2] = await Promise.all([
      fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': kRaceA },
        body: JSON.stringify({ toUserId: alice.id, amountCents: 1000, type: 'REIMBURSEMENT', note: 'Race A' }),
      }),
      fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': kRaceB },
        body: JSON.stringify({ toUserId: alice.id, amountCents: 1000, type: 'REIMBURSEMENT', note: 'Race B' }),
      }),
    ]);

    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const finalBalances = (await (await fetch(`${baseUrl}/api/trips/${trip.id}/balances`, {
      headers: { Cookie: alice.sid },
    })).json()).data;
    assert.equal(finalBalances.find((b) => b.userId === bob.id).netCents, -500);
    assert.equal(finalBalances.reduce((acc, b) => acc + b.netCents, 0), 0);
  });

  it('returns 503 on Redis failure, preserves PostgreSQL payments & outbox during MongoDB outage, replays idempotently, and sorts history DESC', async (t) => {
    const alice = await registerAndLogin('Alice Outbox');
    const bob = await registerAndLogin('Bob Outbox');
    const trip = await createTrip(alice.sid);
    await inviteAndAccept(alice.sid, trip.id, bob);

    // 1. Redis outage during idempotency check -> 503 UNAVAILABLE and zero payment inserted in PG
    const realRedisClient = redis.getClient();
    const downIdemKey = trackIdem(bob.id, `redis-down-${crypto.randomUUID()}`);

    const redisMock = t.mock.method(redis, 'getClient', () => {
      return new Proxy(realRedisClient, {
        get(target, prop) {
          if (prop === 'set') {
            return async (key, ...args) => {
              if (String(key).startsWith('idem:')) {
                throw new Error('Redis connection refused during idempotency check');
              }
              return target.set(key, ...args);
            };
          }
          const value = target[prop];
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });

    const redisOutageRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': downIdemKey },
      body: JSON.stringify({ toUserId: alice.id, amountCents: 400, type: 'PAYMENT', note: 'Panne Redis' }),
    });
    assert.equal(redisOutageRes.status, 503);
    assert.equal((await redisOutageRes.json()).error.code, 'UNAVAILABLE');
    redisMock.mock.restore();

    const pgAfterRedisOutage = await postgres.getPool().query(
      'SELECT COUNT(*)::INTEGER AS cnt FROM payments WHERE trip_id = $1',
      [trip.id]
    );
    assert.equal(pgAfterRedisOutage.rows[0].cnt, 0);

    // 2. Normal payment created while MongoDB is UP -> event #1 persisted in finance_journal + outbox marked processed
    const p1Key = trackIdem(bob.id, `ok-${crypto.randomUUID()}`);
    const okRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: bob.sid, 'Idempotency-Key': p1Key },
      body: JSON.stringify({ toUserId: alice.id, amountCents: 500, type: 'PAYMENT', note: 'Premier' }),
    });
    assert.equal(okRes.status, 201);
    const okPayment = (await okRes.json()).data;

    // Small delay to ensure strict ascending timestamps between event #1 and event #2
    await new Promise((resolve) => setTimeout(resolve, 25));

    // 3. MongoDB outage -> POST /payments STILL succeeds (201), event stays in finance_outbox (processed_at IS NULL), GET /history returns 503
    const mongoMock = t.mock.method(mongodb, 'connect', async () => {
      throw new Error('MongoNetworkError: connection refused');
    });

    const p2Key = trackIdem(alice.id, `mongo-down-${crypto.randomUUID()}`);
    const mongoDownPayRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: alice.sid, 'Idempotency-Key': p2Key },
      body: JSON.stringify({ toUserId: bob.id, amountCents: 250, type: 'PAYMENT', note: 'Pendant panne Mongo' }),
    });
    assert.equal(mongoDownPayRes.status, 201);
    const mongoDownPayment = (await mongoDownPayRes.json()).data;

    const historyDownRes = await fetch(`${baseUrl}/api/trips/${trip.id}/history`, {
      headers: { Cookie: alice.sid },
    });
    assert.equal(historyDownRes.status, 503);
    assert.equal((await historyDownRes.json()).error.code, 'UNAVAILABLE');
    mongoMock.mock.restore();

    // Verify PostgreSQL has both payment and pending outbox event (processed_at IS NULL)
    const pendingOutboxRes = await postgres.getPool().query(
      `SELECT id, event
       FROM finance_outbox
       WHERE event->>'tripId' = $1 AND processed_at IS NULL`,
      [trip.id]
    );
    assert.equal(pendingOutboxRes.rows.length, 1);
    const pendingEvent = pendingOutboxRes.rows[0].event;
    assert.equal(pendingEvent.snapshot.paymentId, mongoDownPayment.id);

    // 4. Replay outbox via CLI script (scripts/replay-outbox.js) AND idempotently repeat writeJournalEventIdempotent
    const rootDir = path.resolve(__dirname, '../../..');
    const { stdout } = await execFileAsync('node', ['scripts/replay-outbox.js'], { cwd: rootDir });
    const cliResult = JSON.parse(stdout.trim());
    assert.equal(cliResult.status, 'ok');
    assert.ok(cliResult.processedCount >= 1);
    assert.ok(cliResult.eventIds.includes(pendingEvent.eventId));

    // Re-running replayOutbox & writeJournalEventIdempotent on the same event must NOT create duplicates ($setOnInsert)
    await journalService.writeJournalEventIdempotent(pendingEvent);
    const secondReplay = await replayOutbox();
    assert.equal(secondReplay.eventIds.includes(pendingEvent.eventId), false);

    // Outbox now completely processed for this trip
    const remainingPending = await postgres.getPool().query(
      `SELECT COUNT(*)::INTEGER AS cnt
       FROM finance_outbox
       WHERE event->>'tripId' = $1 AND processed_at IS NULL`,
      [trip.id]
    );
    assert.equal(remainingPending.rows[0].cnt, 0);

    // MongoDB has exact 1 document for that eventId
    const mongoDb = await mongodb.connect();
    const docCount = await mongoDb.collection('finance_journal').countDocuments({ eventId: pendingEvent.eventId });
    assert.equal(docCount, 1);

    // 5. Add a cancellation event so history contains 3 events, verify DESC date order and pagination
    await new Promise((resolve) => setTimeout(resolve, 25));
    const cancelRes = await fetch(`${baseUrl}/api/trips/${trip.id}/payments/${okPayment.id}`, {
      method: 'DELETE',
      headers: { Cookie: bob.sid },
    });
    assert.equal(cancelRes.status, 204);

    const historyRes = await fetch(`${baseUrl}/api/trips/${trip.id}/history?page=1&limit=2`, {
      headers: { Cookie: alice.sid },
    });
    assert.equal(historyRes.status, 200);
    const historyBody = await historyRes.json();
    assert.equal(historyBody.page, 1);
    assert.equal(historyBody.total, 3);
    assert.equal(historyBody.data.length, 2);

    // Most recent first (PAYMENT_CANCELLED on okPayment, then PAYMENT_CREATED on mongoDownPayment)
    assert.equal(historyBody.data[0].action, 'PAYMENT_CANCELLED');
    assert.equal(historyBody.data[0].snapshot.paymentId, okPayment.id);
    assert.equal(historyBody.data[1].action, 'PAYMENT_CREATED');
    assert.equal(historyBody.data[1].snapshot.paymentId, mongoDownPayment.id);
    assert.ok(new Date(historyBody.data[0].at).getTime() >= new Date(historyBody.data[1].at).getTime());

    const historyPage2 = await (await fetch(`${baseUrl}/api/trips/${trip.id}/history?page=2&limit=2`, {
      headers: { Cookie: alice.sid },
    })).json();
    assert.equal(historyPage2.data.length, 1);
    assert.equal(historyPage2.data[0].action, 'PAYMENT_CREATED');
    assert.equal(historyPage2.data[0].snapshot.paymentId, okPayment.id);
  });
});
