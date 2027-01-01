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

function extractSid(res) {
  const match = /sid=([^;]+)/.exec(res.headers.get('set-cookie') || '');
  return match ? `sid=${match[1]}` : '';
}

async function createAndLogin(name, email) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'Password123!' }),
  });
  const user = (await reg.json()).data;
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Password123!' }),
  });
  return { user, cookie: extractSid(login) };
}

describe('Modules M3 & M4 (Aya): Members, Invitations & Itineraries', () => {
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
      const db = await mongodb.connect();
      const redisClient = redis.getClient();
      if (createdTripIds.length > 0) {
        await db.collection('itineraries').deleteMany({ tripId: { $in: createdTripIds } }).catch(() => {});
        for (const id of createdTripIds) {
          await redisClient.del(`cache:itin:${id}`, `cache:trip:${id}`).catch(() => {});
        }
      }
    } finally {
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
      await Promise.allSettled([postgres.close(), mongodb.close(), redis.close()]);
    }
  });

  it('handles contacts, invitation lifecycle with TTL, member removal (LEFT), and nested itinerary version conflicts', async () => {
    const uid = crypto.randomUUID();
    const owner = await createAndLogin('Aya Owner', `aya-owner-${uid}@safetrip.test`);
    const guest = await createAndLogin('Aya Guest', `aya-guest-${uid}@safetrip.test`);
    const outsider = await createAndLogin('Aya Outsider', `aya-out-${uid}@safetrip.test`);

    // Contacts CRUD
    const addContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: guest.user.email }),
    });
    assert.equal(addContact.status, 201);

    const dupContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: guest.user.email }),
    });
    assert.equal(dupContact.status, 409);

    // Create trip
    const tripRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({
        title: 'Séjour Essaouira',
        destination: 'Essaouira',
        startDate: '2027-09-10',
        endDate: '2027-09-14',
        budgetCents: 180000,
      }),
    });
    const tripId = (await tripRes.json()).data.id;
    createdTripIds.push(tripId);

    // Create invitation
    const invRes = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: guest.user.email, ttlHours: 2 }),
    });
    assert.equal(invRes.status, 201);
    const inv = (await invRes.json()).data;
    assert.ok(inv.code);
    const ttl = await redis.getClient().ttl(`inv:${inv.code}`);
    assert.ok(ttl > 0 && ttl <= 7200);

    // Wrong user cannot verify/accept
    const wrongVerify = await fetch(`${baseUrl}/api/invitations/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: outsider.cookie },
      body: JSON.stringify({ code: inv.code }),
    });
    assert.equal(wrongVerify.status, 403);

    // Right user verifies & accepts
    const okVerify = await fetch(`${baseUrl}/api/invitations/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ code: inv.code }),
    });
    assert.equal(okVerify.status, 200);

    const acceptRes = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ code: inv.code }),
    });
    assert.equal(acceptRes.status, 200);
    assert.equal((await acceptRes.json()).data.role, 'MEMBER');

    // Double accept fails (Redis key removed)
    const doubleAccept = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ code: inv.code }),
    });
    assert.equal(doubleAccept.status, 404);

    // OWNER cannot be removed
    const delOwner = await fetch(`${baseUrl}/api/trips/${tripId}/members/${owner.user.id}`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(delOwner.status, 409);

    // Itineraries CRUD + validations + optimistic locking + cache
    const createItin = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ title: 'Itinéraire Principal' }),
    });
    assert.equal(createItin.status, 201);
    const itin = (await createItin.json()).data;
    assert.equal(itin.version, 1);

    // Step outside trip dates rejected
    const badStep = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/steps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ date: '2027-09-20', title: 'Hors dates', place: 'X' }),
    });
    assert.equal(badStep.status, 400);

    const stepRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/steps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ date: '2027-09-11', title: 'Médina', place: 'Essaouira', version: 1 }),
    });
    assert.equal(stepRes.status, 201);
    const afterStep = (await stepRes.json()).data;
    assert.equal(afterStep.version, 2);
    const stepId = afterStep.steps[0].stepId;

    // Activity invalid time range rejected
    const badAct = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/steps/${stepId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ start: '14:00', end: '12:00', title: 'Invalide', description: '' }),
    });
    assert.equal(badAct.status, 400);

    const okAct = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/steps/${stepId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guest.cookie },
      body: JSON.stringify({ start: '10:00', end: '12:30', title: 'Visite Remparts', description: 'Skala' }),
    });
    assert.equal(okAct.status, 201);

    // Optimistic locking conflict (stale version 1)
    const conflictRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ title: 'Conflit', version: 1 }),
    });
    assert.equal(conflictRes.status, 409);

    // Note author enforcement: owner creates note, guest cannot delete it? Wait: spec allows author or owner; guest creating note cannot be deleted by another MEMBER, or test owner note vs guest deletion!
    const noteRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ text: 'Note du propriétaire' }),
    });
    assert.equal(noteRes.status, 201);
    const noteId = (await noteRes.json()).data.notes[0].noteId;

    const guestDelOwnerNote = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itin.id}/notes/${noteId}`, {
      method: 'DELETE',
      headers: { Cookie: guest.cookie },
    });
    assert.equal(guestDelOwnerNote.status, 403);

    // Cache populated on GET & invalidated on write
    const listItin = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries`, { headers: { Cookie: guest.cookie } });
    assert.equal(listItin.status, 200);
    assert.ok(await redis.getClient().get(`cache:itin:${tripId}`));

    // Remove MEMBER -> LEFT -> immediately 403
    const removeGuest = await fetch(`${baseUrl}/api/trips/${tripId}/members/${guest.user.id}`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(removeGuest.status, 204);

    const removedAccess = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries`, {
      headers: { Cookie: guest.cookie },
    });
    assert.equal(removedAccess.status, 403);

    // Delete contact & soft-delete trip cleanup
    await fetch(`${baseUrl}/api/contacts/${guest.user.id}`, { method: 'DELETE', headers: { Cookie: owner.cookie } });
    await fetch(`${baseUrl}/api/trips/${tripId}`, { method: 'DELETE', headers: { Cookie: owner.cookie } });
  });

  it('covers contact validation, invitation refusal/cancellation, OWNER-only gates, full itinerary CRUD, sorting, and note RBAC', async () => {
    const uid = crypto.randomUUID();
    const owner = await createAndLogin('Aya Owner 2', `aya-owner2-${uid}@safetrip.test`);
    const memberA = await createAndLogin('Aya Member A', `aya-mema-${uid}@safetrip.test`);
    const memberB = await createAndLogin('Aya Member B', `aya-memb-${uid}@safetrip.test`);

    // Self-contact -> 400, unknown user contact -> 404
    const selfContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: owner.user.email }),
    });
    assert.equal(selfContact.status, 400);

    const unknownContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: `missing-${uid}@safetrip.test` }),
    });
    assert.equal(unknownContact.status, 404);

    // Create trip
    const tripRes = await fetch(`${baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({
        title: 'Circuit Atlas',
        destination: 'Imlil',
        startDate: '2027-10-10',
        endDate: '2027-10-16',
        budgetCents: 220000,
      }),
    });
    assert.equal(tripRes.status, 201);
    const tripId = (await tripRes.json()).data.id;
    createdTripIds.push(tripId);

    // Invalid TTL rejected
    const badTtl = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberA.user.email, ttlHours: 0 }),
    });
    assert.equal(badTtl.status, 400);

    // Refuse invitation lifecycle
    const invRefuseRes = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberA.user.email, ttlHours: 4 }),
    });
    assert.equal(invRefuseRes.status, 201);
    const invRefuse = (await invRefuseRes.json()).data;

    const refused = await fetch(`${baseUrl}/api/invitations/refuse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ code: invRefuse.code }),
    });
    assert.equal(refused.status, 200);
    assert.equal(await redis.getClient().get(`inv:${invRefuse.code}`), null);

    // Cancel invitation lifecycle
    const invCancelRes = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberA.user.email, ttlHours: 4 }),
    });
    const invCancel = (await invCancelRes.json()).data;

    const cancelled = await fetch(`${baseUrl}/api/trips/${tripId}/invitations/${invCancel.id}`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(cancelled.status, 204);
    assert.equal(await redis.getClient().get(`inv:${invCancel.code}`), null);

    const verifyCancelled = await fetch(`${baseUrl}/api/invitations/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ code: invCancel.code }),
    });
    assert.equal(verifyCancelled.status, 404);

    // Join both memberA and memberB
    const invA = (await (await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberA.user.email, ttlHours: 4 }),
    })).json()).data;
    await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ code: invA.code }),
    });

    const invB = (await (await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberB.user.email, ttlHours: 4 }),
    })).json()).data;
    await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberB.cookie },
      body: JSON.stringify({ code: invB.code }),
    });

    // Inviting already-active member returns 409
    const dupMemberInv = await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ email: memberA.user.email, ttlHours: 2 }),
    });
    assert.equal(dupMemberInv.status, 409);

    // Non-owner MEMBER cannot list/create invitations or remove members -> 403
    assert.equal((await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, { headers: { Cookie: memberA.cookie } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/trips/${tripId}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ email: `other-${uid}@safetrip.test` }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/trips/${tripId}/members/${memberB.user.id}`, {
      method: 'DELETE',
      headers: { Cookie: memberA.cookie },
    })).status, 403);

    // Full itinerary lifecycle + sorting + optimistic version + cache invalidation
    const itinRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ title: 'Itinéraire Initial' }),
    });
    const itinId = (await itinRes.json()).data.id;

    // Warm cache then rename itinerary
    await fetch(`${baseUrl}/api/trips/${tripId}/itineraries`, { headers: { Cookie: owner.cookie } });
    assert.ok(await redis.getClient().get(`cache:itin:${tripId}`));

    const renameRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ title: 'Itinéraire Atlas', version: 1 }),
    });
    assert.equal(renameRes.status, 200);
    assert.equal(await redis.getClient().get(`cache:itin:${tripId}`), null);

    // Reject boolean version (strict integer check)
    const badBoolVersion = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ title: 'Bad Version', version: true }),
    });
    assert.equal(badBoolVersion.status, 400);

    // Add steps out of order -> sorted chronologically by date
    await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ date: '2027-10-14', title: 'Sommet', place: 'Toubkal', version: 2 }),
    });
    const secondStepRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ date: '2027-10-11', title: 'Départ', place: 'Imlil', version: 3 }),
    });
    const afterTwoSteps = (await secondStepRes.json()).data;
    assert.deepEqual(afterTwoSteps.steps.map((s) => s.date), ['2027-10-11', '2027-10-14']);
    const firstStepId = afterTwoSteps.steps[0].stepId;

    // Update step
    const updStepRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ date: '2027-10-12', title: 'Départ Révisé', place: 'Armed', version: 4 }),
    });
    assert.equal(updStepRes.status, 200);
    assert.equal((await updStepRes.json()).data.steps[0].title, 'Départ Révisé');

    // Add activities out of order -> sorted chronologically by start
    await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ start: '15:00', end: '17:00', title: 'Thé berbère', description: 'Refuge', version: 5 }),
    });
    const secondActRes = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ start: '08:30', end: '11:30', title: 'Randonnée', description: 'Vallée', version: 6 }),
    });
    const afterActs = (await secondActRes.json()).data;
    const targetStep = afterActs.steps.find((s) => s.stepId === firstStepId);
    assert.deepEqual(targetStep.activities.map((a) => a.start), ['08:30', '15:00']);
    const actId = targetStep.activities[0].activityId;

    // Update & delete activity (plus stale version check -> 409)
    const staleActUpd = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}/activities/${actId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ start: '09:00', end: '12:00', title: 'Rando', description: 'Maj', version: 1 }),
    });
    assert.equal(staleActUpd.status, 409);

    const okActUpd = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}/activities/${actId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ start: '09:00', end: '12:00', title: 'Rando Maj', description: 'OK', version: 7 }),
    });
    assert.equal(okActUpd.status, 200);

    const delAct = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}/activities/${actId}?version=8`, {
      method: 'DELETE',
      headers: { Cookie: memberB.cookie },
    });
    assert.equal(delAct.status, 200);
    assert.equal((await delAct.json()).data.steps.find((s) => s.stepId === firstStepId).activities.length, 1);

    // Note CRUD & RBAC: memberA creates & edits own note; memberB receives 403; OWNER can delete memberA's note
    const noteCreate = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ text: 'Prévoir veste chaude', version: 9 }),
    });
    assert.equal(noteCreate.status, 201);
    const noteId = (await noteCreate.json()).data.notes[0].noteId;

    const memberAEdit = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/notes/${noteId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberA.cookie },
      body: JSON.stringify({ text: 'Prévoir veste polaire', version: 10 }),
    });
    assert.equal(memberAEdit.status, 200);

    const memberBEdit = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/notes/${noteId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: memberB.cookie },
      body: JSON.stringify({ text: 'Piraté', version: 11 }),
    });
    assert.equal(memberBEdit.status, 403);

    const ownerDelNote = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/notes/${noteId}?version=11`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(ownerDelNote.status, 200);
    assert.equal((await ownerDelNote.json()).data.notes.length, 0);

    // Delete step & delete itinerary -> 204
    const delStep = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}/steps/${firstStepId}?version=12`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(delStep.status, 200);

    const delItin = await fetch(`${baseUrl}/api/trips/${tripId}/itineraries/${itinId}?version=13`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    });
    assert.equal(delItin.status, 204);

    await fetch(`${baseUrl}/api/trips/${tripId}`, { method: 'DELETE', headers: { Cookie: owner.cookie } });
  });
});
