const crypto = require('node:crypto');
const postgres = require('../../config/postgres');
const membersRepository = require('./members.repository');
const { getReadyRedisClient, invalidateCacheKeys } = require('../../utils/cache');
const {
  assertUuid,
  assertEmail,
  assertIntInRange,
  assertNonEmptyString,
  formatDateOnly,
  mapPgError,
} = require('../../utils/validators');
const {
  validationError,
  forbiddenError,
  notFoundError,
  conflictError,
  unavailableError,
} = require('../../utils/errors');

function toContactDto(row) {
  return {
    userId: row.user_id,
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
  };
}

function toMemberDto(row) {
  return {
    userId: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
  };
}

function toInvitationDto(row) {
  return {
    id: row.id,
    tripId: row.trip_id,
    email: row.email,
    invitedBy: row.invited_by,
    status: row.status,
    expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

async function requireRedis() {
  try {
    return await getReadyRedisClient();
  } catch {
    throw unavailableError('Service Redis indisponible pour gérer les codes d’invitation.');
  }
}

async function listContacts(userId) {
  const rows = await membersRepository.listContacts(userId);
  return rows.map(toContactDto);
}

async function addContact(userId, { email }) {
  const cleanEmail = assertEmail(email);
  const targetUser = await membersRepository.findUserByEmail(cleanEmail);
  if (!targetUser) {
    throw notFoundError('Aucun utilisateur trouvé avec cette adresse e-mail.');
  }

  if (targetUser.id === userId) {
    throw validationError('Vous ne pouvez pas vous ajouter vous-même en contact.');
  }

  await membersRepository.addContact(userId, targetUser.id);
  return {
    userId: targetUser.id,
    name: targetUser.name,
    email: targetUser.email,
    phone: targetUser.phone ?? null,
  };
}

async function removeContact(userId, rawContactId) {
  const contactUserId = assertUuid(rawContactId, 'userId');
  const removed = await membersRepository.removeContact(userId, contactUserId);
  if (!removed) {
    throw notFoundError('Contact introuvable.');
  }
}

async function listMembers(tripId) {
  const rows = await membersRepository.listActiveMembers(tripId);
  return rows.map(toMemberDto);
}

async function removeMember(tripId, rawTargetUserId) {
  const targetUserId = assertUuid(rawTargetUserId, 'userId');
  const existing = await membersRepository.findMemberRow(tripId, targetUserId);
  if (!existing || existing.status !== 'ACTIVE') {
    throw notFoundError('Participant actif introuvable.');
  }

  if (existing.role === 'OWNER') {
    throw conflictError('Le propriétaire du voyage ne peut pas être retiré.');
  }

  await membersRepository.markMemberLeft(tripId, targetUserId);
  await invalidateCacheKeys(`cache:trip:${tripId}`, `cache:balances:${tripId}`);
}

async function listInvitations(tripId) {
  const rows = await membersRepository.listTripInvitations(tripId);
  return rows.map(toInvitationDto);
}

async function createInvitation(tripId, invitedBy, { email, ttlHours = 24 }) {
  const cleanEmail = assertEmail(email);
  const validTtlHours = assertIntInRange(
    ttlHours === undefined ? 24 : ttlHours,
    'ttlHours',
    1,
    168
  );

  const alreadyMember = await membersRepository.isEmailActiveMember(tripId, cleanEmail);
  if (alreadyMember) {
    throw conflictError('Cet utilisateur participe déjà activement à ce voyage.');
  }

  const redisClient = await requireRedis();
  const pool = postgres.getPool();
  const client = await pool.connect();
  let createdInvitationId = null;
  let redisCodeWritten = null;

  try {
    await client.query('BEGIN');
    const invitation = await membersRepository.createInvitationWithClient(client, {
      tripId,
      email: cleanEmail,
      invitedBy,
      ttlHours: validTtlHours,
    });
    createdInvitationId = invitation.id;

    const ttlSeconds = validTtlHours * 3600;
    let code = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = crypto.randomBytes(5).toString('hex').toUpperCase();
      const setRes = await redisClient.set(`inv:${candidate}`, invitation.id, 'EX', ttlSeconds, 'NX');
      if (setRes === 'OK') {
        code = candidate;
        redisCodeWritten = candidate;
        await redisClient.set(`inv:rev:${invitation.id}`, candidate, 'EX', ttlSeconds);
        break;
      }
    }

    if (!code) {
      throw conflictError('Impossible de générer un code d’invitation unique.');
    }

    await client.query('COMMIT');
    return {
      ...toInvitationDto(invitation),
      code,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (redisCodeWritten && createdInvitationId) {
      await redisClient.del(`inv:${redisCodeWritten}`, `inv:rev:${createdInvitationId}`).catch(() => {});
    }
    if (error.code === '23505' || error.code === '23514') {
      throw mapPgError(error);
    }
    if (error.name === 'MaxRetriesPerRequestError' || (error.message && error.message.toLowerCase().includes('redis'))) {
      throw unavailableError('Service Redis indisponible pour créer l’invitation.');
    }
    throw error;
  } finally {
    client.release();
  }
}

async function cancelInvitation(tripId, rawInvitationId) {
  const invitationId = assertUuid(rawInvitationId, 'id');
  const cancelled = await membersRepository.cancelInvitation(tripId, invitationId);
  if (!cancelled) {
    throw notFoundError('Invitation en attente introuvable.');
  }

  try {
    const redisClient = await getReadyRedisClient();
    const code = await redisClient.get(`inv:rev:${invitationId}`);
    if (code) {
      await redisClient.del(`inv:${code}`, `inv:rev:${invitationId}`);
    } else {
      await redisClient.del(`inv:rev:${invitationId}`);
    }
  } catch (error) {
    console.warn('Nettoyage Redis invitation ignoré après annulation SQL :', error.message);
  }
}

async function resolveInvitationCode(rawCode) {
  const code = assertNonEmptyString(rawCode, 'code', 32).toUpperCase();
  const redisClient = await requireRedis();

  let invitationId;
  try {
    invitationId = await redisClient.get(`inv:${code}`);
  } catch {
    throw unavailableError('Service Redis indisponible pour vérifier le code d’invitation.');
  }

  if (!invitationId) {
    throw notFoundError('Code d’invitation invalide ou expiré.');
  }

  return { code, invitationId, redisClient };
}

async function verifyInvitation(user, { code }) {
  const { invitationId } = await resolveInvitationCode(code);
  const inv = await membersRepository.findInvitationWithTrip(invitationId);

  if (!inv || inv.deleted_at !== null || inv.status !== 'PENDING' || new Date(inv.expires_at) <= new Date()) {
    throw notFoundError('Invitation invalide, annulée ou expirée.');
  }

  if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
    throw forbiddenError('Cette invitation est réservée à un autre destinataire.');
  }

  return {
    invitationId: inv.id,
    tripId: inv.trip_id,
    tripTitle: inv.trip_title,
    destination: inv.destination,
    startDate: formatDateOnly(inv.start_date),
    endDate: formatDateOnly(inv.end_date),
    expiresAt: inv.expires_at instanceof Date ? inv.expires_at.toISOString() : inv.expires_at,
  };
}

async function respondInvitation(user, { code }, action) {
  const { code: cleanCode, invitationId, redisClient } = await resolveInvitationCode(code);
  const pool = postgres.getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const invRes = await client.query(
      `SELECT i.id, i.trip_id, i.email, i.status, i.expires_at, t.deleted_at
       FROM invitations i
       JOIN trips t ON t.id = i.trip_id
       WHERE i.id = $1
       FOR UPDATE`,
      [invitationId]
    );

    if (invRes.rows.length === 0 || invRes.rows[0].deleted_at !== null) {
      throw notFoundError('Invitation ou voyage introuvable.');
    }

    const inv = invRes.rows[0];
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      throw forbiddenError('Cette invitation est réservée à un autre destinataire.');
    }

    if (inv.status === 'CANCELLED' || new Date(inv.expires_at) <= new Date()) {
      throw notFoundError('Invitation annulée ou expirée.');
    }

    if (inv.status !== 'PENDING') {
      throw conflictError('Cette invitation a déjà été traitée.');
    }

    if (action === 'REFUSED') {
      await client.query(
        `UPDATE invitations SET status = 'REFUSED', responded_at = NOW() WHERE id = $1`,
        [inv.id]
      );
      await client.query('COMMIT');
      await redisClient.del(`inv:${cleanCode}`, `inv:rev:${inv.id}`).catch(() => {});
      return { status: 'REFUSED' };
    }

    const memberRes = await client.query(
      `SELECT status FROM trip_members WHERE trip_id = $1 AND user_id = $2`,
      [inv.trip_id, user.id]
    );
    if (memberRes.rows.length > 0 && memberRes.rows[0].status === 'ACTIVE') {
      throw conflictError('Vous êtes déjà participant actif de ce voyage.');
    }

    await client.query(
      `UPDATE invitations SET status = 'ACCEPTED', responded_at = NOW() WHERE id = $1`,
      [inv.id]
    );

    const upsertRes = await client.query(
      `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at, left_at)
       VALUES ($1, $2, 'MEMBER', 'ACTIVE', NOW(), NULL)
       ON CONFLICT (trip_id, user_id)
       DO UPDATE SET status = 'ACTIVE', role = 'MEMBER', joined_at = NOW(), left_at = NULL
       RETURNING trip_id, user_id, role, status`,
      [inv.trip_id, user.id]
    );

    await client.query('COMMIT');
    await redisClient.del(`inv:${cleanCode}`, `inv:rev:${inv.id}`).catch(() => {});
    await invalidateCacheKeys(`cache:trip:${inv.trip_id}`);

    const membership = upsertRes.rows[0];
    return {
      tripId: membership.trip_id,
      userId: membership.user_id,
      name: user.name,
      role: membership.role,
      status: membership.status,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw mapPgError(error);
  } finally {
    client.release();
  }
}

module.exports = {
  listContacts,
  addContact,
  removeContact,
  listMembers,
  removeMember,
  listInvitations,
  createInvitation,
  cancelInvitation,
  verifyInvitation,
  acceptInvitation: (user, payload) => respondInvitation(user, payload, 'ACCEPTED'),
  refuseInvitation: (user, payload) => respondInvitation(user, payload, 'REFUSED'),
};
