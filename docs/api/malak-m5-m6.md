# Documentation Technique — Lot Malak (M5, M6, M7 Redis HA, M8)

Ce document décrit les modules financiers et la haute disponibilité Redis assignés à **Malak** dans SafeTrip : dépenses, répartition, budget, soldes, paiements, remboursements, idempotence, outbox vers MongoDB et tolérance aux pannes via Redis Sentinel.

---

## 1. Périmètre et responsabilités

| Module / Tâche | Libellé | Responsabilité principale |
| :--- | :--- | :--- |
| **M5 (`MA-01`–`MA-03`)** | Dépenses, Répartition & Budget | CRUD dépenses en PostgreSQL, validation stricte côté serveur en centimes entiers, répartitions `EQUAL` (tri `userId ASC` + reste aux premiers identifiants) et `CUSTOM`, calcul des totaux par catégorie/budget et soldes nets (`SUM(netCents) === 0`), cache Redis `cache:balances:{tripId}` (`TTL = 120` s). |
| **M6 (`MA-04`–`MA-06`)** | Paiements, Remboursements & Outbox | Enregistrement et annulation logique de règlements (`PAYMENT`, `REIMBURSEMENT`), verrou transactionnel par voyage (`pg_advisory_xact_lock`), vérification de dette sur PostgreSQL (`409 CONFLICT`), idempotence Redis (`idem:{userId}:{key}`, `TTL = 600` s, refus `503` si Redis est en panne), journalisation asynchrone via `finance_outbox` → MongoDB `finance_journal` et outil de reprise [replay-outbox.js](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/replay-outbox.js). |
| **M7 (`MA-07`, `MA-08`)** | ACL & HA Redis Sentinel | Durcissement ACL Redis (`default off`, `safetrip_app` restreint, `monitor`, `repl`, `sentinel_ctrl`) et cluster Redis Master + Replica + 3 Sentinels (`quorum = 2`) dans [docker/ha/compose.redis.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.redis.yml). |
| **M8 (`MA-09`)** | Tests & Preuves | Suites [finance.test.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/tests/malak/finance.test.js) et [payments.test.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/tests/malak/payments.test.js), dossiers Postman M5/M6 dans [SafeTrip.postman_collection.json](file:///c:/Users/ayaso/Desktop/SafeTrip/postman/SafeTrip.postman_collection.json), preuves HA Redis. |

---

## 2. Module M5 — Dépenses, Répartition & Budget

### 2.1 Endpoints REST ([finance.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/finance/finance.routes.js))

Toutes les routes requièrent `requireAuth` et `requireMember()` (`ACTIVE` dans PostgreSQL). Aucun montant calculé côté frontend n'est accepté sans contrôle serveur.

| Méthode & Route | Droit spécifique | Règles métier & comportement | Bases utilisées | Codes HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/trips/:tripId/expenses` | Membre `ACTIVE` | Filtre optionnel `category`, pagination `page`/`limit`. Exclut `deleted_at IS NOT NULL`. Retourne `{ data, page, total }`. | PostgreSQL | `200`, `400`, `401`, `403` |
| `POST /api/trips/:tripId/expenses` | Membre `ACTIVE` | Transaction SQL avec verrou `pg_advisory_xact_lock`. Valide `amountCents > 0`, `paidBy` membre `ACTIVE`, calcul/contrôle des parts dans `expense_shares` (`SUM(shareCents) === amountCents`), puis invalide `cache:balances:{tripId}`. | PostgreSQL + Redis | `201`, `400`, `401`, `403` |
| `GET /api/trips/:tripId/expenses/:id` | Membre `ACTIVE` | Retourne la dépense active et ses `shares[]` triées par `userId ASC`. | PostgreSQL | `200`, `400`, `401`, `403`, `404` |
| `PUT /api/trips/:tripId/expenses/:id` | Auteur ou `OWNER` | Vérifie existence (`404`) et droit auteur (`created_by`) ou `OWNER` (`403` sinon). Recalcule `expense_shares` dans la même transaction et invalide `cache:balances:{tripId}`. | PostgreSQL + Redis | `200`, `400`, `401`, `403`, `404` |
| `DELETE /api/trips/:tripId/expenses/:id` | Auteur ou `OWNER` | Suppression logique (`UPDATE expenses SET deleted_at = NOW()`), jamais `DELETE` SQL physique. Invalide `cache:balances:{tripId}`. | PostgreSQL + Redis | `204`, `400`, `401`, `403`, `404` |
| `GET /api/trips/:tripId/summary` | Membre `ACTIVE` | Retourne `budgetCents`, `spentCents`, `remainingCents`, `expenseCount` et `byCategory[]`. Utilise `cache:balances:{tripId}` (`TTL = 120` s) avec repli PG si Redis est indisponible. | PostgreSQL + Redis | `200`, `401`, `403` |
| `GET /api/trips/:tripId/balances` | Membre `ACTIVE` | Retourne `paidCents`, `shareCents`, `sentPaymentsCents`, `receivedPaymentsCents` et `netCents` par participant (`SUM(netCents) === 0`), mis en cache sous `cache:balances:{tripId}` (`TTL = 120` s). | PostgreSQL + Redis | `200`, `401`, `403` |

### 2.2 Algorithme de répartition ([split.service.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/finance/split.service.js))

- **Mode `EQUAL` :**
  - Participants `ACTIVE` du voyage triés par `userId ASC`.
  - Part de base : `Math.floor(amountCents / n)`.
  - Centimes restants (`r = amountCents % n`) attribués `+1` aux `r` premiers participants triés.
  - Garantit exactement `SUM(shareCents) === amountCents`.
- **Mode `CUSTOM` :**
  - Tableau non vide d'objets `{ userId, shareCents }` avec `shareCents` entier `>= 0`, aucun doublon d'utilisateur, chaque `userId` membre `ACTIVE` du voyage, et `SUM(shareCents) === amountCents`.

---

## 3. Module M6 — Paiements, Remboursements, Idempotence & Outbox

### 3.1 Endpoints REST ([finance.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/finance/finance.routes.js))

| Méthode & Route | Droit spécifique | Règles métier & comportement | Bases utilisées | Codes HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/trips/:tripId/payments` | Membre `ACTIVE` | Liste paginée des paiements actifs (`cancelled_at IS NULL`), triés par `created_at DESC`. | PostgreSQL | `200`, `400`, `401`, `403` |
| `POST /api/trips/:tripId/payments` | Membre `ACTIVE` (`OWNER` seul peut fixer `fromUserId != req.user.id`) | Exige `Idempotency-Key`. Réservation atomique Redis `idem:{userId}:{key}` (`SET NX EX 600`). Transaction SQL avec `pg_advisory_xact_lock`, contrôle dette restante sur PostgreSQL pour `REIMBURSEMENT` (`409` si dépassée), insertion dans `payments` et `finance_outbox`, invalidation `cache:balances:{tripId}`, puis écriture MongoDB `finance_journal` avec `$setOnInsert`. | PostgreSQL + Redis + MongoDB | `201`, `400`, `401`, `403`, `409`, `503` |
| `DELETE /api/trips/:tripId/payments/:id` | Émetteur (`from_user`) ou `OWNER` | Annulation logique (`cancelled_at = NOW()`), insertion événement `PAYMENT_CANCELLED` dans `finance_outbox`, invalidation `cache:balances:{tripId}`, puis écriture post-commit vers `finance_journal`. | PostgreSQL + Redis + MongoDB | `204`, `400`, `401`, `403`, `404` |
| `GET /api/trips/:tripId/history` | Membre `ACTIVE` | Lit `finance_journal` dans MongoDB filtré par `tripId`, trié par `at DESC`, paginé `{ data, page, total }`. Renvoie `503 UNAVAILABLE` si MongoDB est hors ligne. | MongoDB | `200`, `400`, `401`, `403`, `503` |

### 3.2 Formule des soldes et plafond de remboursement

Pour chaque participant :
$$\text{netCents} = \text{paidCents} - \text{shareCents} + \text{sentPaymentsCents} - \text{receivedPaymentsCents}$$

Lors d'un `REIMBURSEMENT` de `fromUserId` vers `toUserId` (calculé **exclusivement sur PostgreSQL** à l'intérieur du verrou `pg_advisory_xact_lock`, jamais depuis le cache Redis) :
- Dette nette de l'émetteur : `senderDebtCents = Math.max(0, -net(fromUser))`
- Créance nette du bénéficiaire : `recipientCreditCents = Math.max(0, net(toUser))`
- Plafond autorisé : `maxReimbursableCents = Math.min(senderDebtCents, recipientCreditCents)`
- Tout montant supérieur est rejeté par `409 CONFLICT` (`PAYMENT` entre membres reste autorisé à titre d'avance).

### 3.3 Idempotence Redis & Outbox PostgreSQL → MongoDB

1. **Idempotence (`idem:{userId}:{key}`, TTL 600 s) :**
   - `SET ... NX EX 600` pose un état `PENDING` lié à un hash SHA-256 canonique du payload.
   - Si une seconde requête identique arrive en concurrence (`PENDING`), elle attend brièvement la finalisation de la première et reçoit le même résultat (`payment.id` unique) ; si la première échoue avant `COMMIT`, la réservation `PENDING` est libérée.
   - Si la même clé est réutilisée avec un payload différent → `409 CONFLICT`.
   - Si Redis est indisponible lors de la réservation/lecture d'idempotence → `503 UNAVAILABLE` (aucun paiement créé en PostgreSQL).
2. **Outbox transactionnelle → MongoDB `finance_journal` :**
   - Le paiement et l'événement JSONB (`eventId`, `tripId`, `actorId`, `action`, `entity`, `snapshot`, `at`) sont commités ensemble dans PostgreSQL (`finance_outbox`).
   - Après `COMMIT`, [journal.service.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/finance/journal.service.js) exécute `updateOne({ eventId }, { $setOnInsert: doc }, { upsert: true })` dans MongoDB puis renseigne `finance_outbox.processed_at = NOW()`.
   - En cas de panne MongoDB, le paiement reste validé (`201`) dans PostgreSQL et `processed_at` reste `NULL` jusqu'au rejeu via `node scripts/replay-outbox.js`.

---

## 4. Interfaces Frontend (Lot Malak)

| Page HTML | Contrôleur JS | Fonctionnalités UI |
| :--- | :--- | :--- |
| [expenses.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/expenses.html) | [expenses.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/malak/expenses.js) | Résumé budgétaire + barre de progression + totaux par catégorie, tableau des soldes nets, ajout/modification/suppression de dépenses (`EQUAL` / `CUSTOM`), modal de détail des parts, filtrage par catégorie et pagination. |
| [payments.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/payments.html) | [payments.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/malak/payments.js) | Soldes actualisés avec montants envoyés/reçus, formulaire de paiement/remboursement avec génération d'en-tête `Idempotency-Key`, liste paginée des paiements actifs avec annulation conditionnelle, historique financier MongoDB paginé avec alerte dédiée en cas de panne MongoDB. |

---

## 5. Module M7 & M8 — Sécurité ACL & Haute Disponibilité Redis Sentinel (`MA-07`, `MA-08`)

- **ACL (`MA-07`) :** [users.acl.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/users.acl.template) et [redis-ha-entrypoint.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/redis-ha-entrypoint.sh) désactivent `default`, cantonnent `safetrip_app` aux préfixes applicatifs (`sess:*`, `rl:*`, `inv:*`, `cache:*`, `idem:*`), ajoutent `+role` pour `ioredis` Sentinel tout en interdisant `FLUSHALL`/`FLUSHDB`/`CONFIG`/`KEYS`, et isolent le compte Sentinel (`sentinel_ctrl`) sans aucun droit sur les clés applicatives (`resetkeys`, canal limité à `&__sentinel__:hello`).
- **Topologie Sentinel HA (`MA-08`) :** [docker/ha/compose.redis.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.redis.yml) déploie `safetrip-redis-master` (`172.25.0.10`), `safetrip-redis-replica` (`172.25.0.11`) et 3 Sentinels (`172.25.0.21..23`, `quorum = 2`, `requirepass` séparé).
- **Failover réel vérifié :** arrêt de `redis-master` → quorum `3/2`, promotion automatique de `redis-replica` en `5,03 s`, continuité des sessions et écritures du backend connecté via `REDIS_SENTINELS` sans redémarrage, puis réintégration automatique de l'ancien master en `replica` en `12 s` ([18-redis-ha-sentinel-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/18-redis-ha-sentinel-and-failover.txt)).
