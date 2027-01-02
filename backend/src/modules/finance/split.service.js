const { assertUuid, assertIntInRange } = require('../../utils/validators');
const { validationError } = require('../../utils/errors');

function compareUuidAsc(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function computeEqualShares(amountCents, memberIds) {
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    throw validationError('Le voyage ne contient aucun participant actif pour répartir la dépense.');
  }

  const sortedIds = [...memberIds].sort(compareUuidAsc);
  const count = sortedIds.length;
  const baseShare = Math.floor(amountCents / count);
  const remainder = amountCents % count;

  return sortedIds.map((userId, index) => ({
    userId,
    shareCents: baseShare + (index < remainder ? 1 : 0),
  }));
}

function validateCustomShares(amountCents, rawShares, activeMemberSet) {
  if (!Array.isArray(rawShares) || rawShares.length === 0) {
    throw validationError('Le champ shares doit être un tableau non vide pour une répartition personnalisée.');
  }

  const seen = new Set();
  const normalized = [];
  let sum = 0;

  for (let i = 0; i < rawShares.length; i += 1) {
    const entry = rawShares[i];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw validationError(`L’élément shares[${i}] doit être un objet.`);
    }

    const userId = assertUuid(entry.userId, `shares[${i}].userId`);
    if (seen.has(userId)) {
      throw validationError('Les parts personnalisées ne peuvent pas contenir deux fois le même participant.');
    }
    seen.add(userId);

    if (!activeMemberSet.has(userId)) {
      throw validationError('Chaque participant des parts doit être membre actif du voyage.');
    }

    const shareCents = assertIntInRange(entry.shareCents, `shares[${i}].shareCents`, 0, 2147483647);
    sum += shareCents;
    normalized.push({ userId, shareCents });
  }

  if (sum !== amountCents) {
    throw validationError(
      `La somme des parts (${sum} centimes) doit être exactement égale au montant de la dépense (${amountCents} centimes).`
    );
  }

  normalized.sort((a, b) => compareUuidAsc(a.userId, b.userId));
  return normalized;
}

function resolveSplitShares({ amountCents, splitType, shares, sortedActiveMemberIds }) {
  let mode;

  if (splitType !== undefined && splitType !== null && String(splitType).trim() !== '') {
    mode = String(splitType).trim().toUpperCase();
    if (mode !== 'EQUAL' && mode !== 'CUSTOM') {
      throw validationError('Le champ splitType doit valoir EQUAL ou CUSTOM.');
    }
  } else {
    mode = shares !== undefined ? 'CUSTOM' : 'EQUAL';
  }

  if (mode === 'EQUAL') {
    if (shares !== undefined) {
      if (!Array.isArray(shares)) {
        throw validationError('Le champ shares doit être un tableau.');
      }
      if (shares.length > 0) {
        throw validationError('Ne fournissez pas de parts personnalisées lorsque splitType vaut EQUAL.');
      }
    }

    return {
      splitType: 'EQUAL',
      shares: computeEqualShares(amountCents, sortedActiveMemberIds),
    };
  }

  return {
    splitType: 'CUSTOM',
    shares: validateCustomShares(amountCents, shares, new Set(sortedActiveMemberIds)),
  };
}

module.exports = {
  computeEqualShares,
  validateCustomShares,
  resolveSplitShares,
};
