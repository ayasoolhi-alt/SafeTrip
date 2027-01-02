# SafeTrip — Architecture Multi-Bases, Sécurité et Haute Disponibilité

Ce document consolide les choix techniques, la répartition des trois moteurs de bases de données, les mécanismes de sécurité et les procédures de haute disponibilité mis en œuvre et vérifiés dans SafeTrip.

---

## 1. Justification des trois moteurs de bases de données

SafeTrip applique le principe de **persistance polyglotte** avec exactement trois SGBD spécialisés, pilotés nativement (`pg`, `mongodb`, `ioredis`) sans SQLite ni ORM :

| Moteur | Paradigme | Pourquoi ce moteur dans SafeTrip | Alternatives évitées |
| :--- | :--- | :--- | :--- |
| **PostgreSQL 16** | Relationnel ACID (`SQL`) | Garantit l'intégrité référentielle (utilisateurs, voyages, participations, facturation), les contraintes `CHECK` sur les dates/montants en centimes, les transactions multi-tables (`CREATE TRIP`, `ACCEPT INVITATION`, `CREATE PAYMENT`) et les verrous transactionnels (`pg_advisory_xact_lock`, `FOR UPDATE`) contre la concurrence financière. | Un seul NoSQL rendrait complexes et risquées les écritures transactionnelles sur les soldes, dettes et rôles. |
| **MongoDB 7** | Document JSON / BSON | Stocke naturellement les structures hiérarchiques imbriquées de taille variable (`trip_details` avec checklist/tags, `itineraries` avec étapes → activités → notes et versionnement atomique via `arrayFilters`) ainsi que le journal d'audit `finance_journal` sans multiplier les jointures SQL. | Modéliser étapes/activités/notes/checklists uniquement en tables relationnelles alourdirait les lectures complètes et rigidifierait les schémas évolutifs. |
| **Redis 7.4** | Clé-valeur en mémoire | Offre des temps de réponse sub-milliseconde et une expiration native **TTL** indispensable pour les sessions (`sess:*` 7200 s), la limitation anti-bruteforce (`rl:login:*` 900 s), les codes d'invitation expirables (`inv:*`), les caches reconstructibles (`cache:*`) et le verrouillage atomique d'idempotence (`SET NX EX` sur `idem:*`). | Stocker sessions éphémères, compteurs et TTL en SQL générerait une forte charge I/O disque et des nettoyages périodiques manuels. |

---

## 2. Cartographie des données et flux entre bases

### 2.1 Schémas PostgreSQL (9 tables, `snake_case`)

1. [000_core.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/000_core.sql) & [100_inas.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/100_inas.sql) :
   - `users` (`id`, `name`, `email` unique insensible à la casse via `uq_users_email_lower`, `password_hash`, `phone`, `created_at`)
   - `trips` (`id`, `owner_id`, `title`, `destination`, `start_date`, `end_date` `CHECK >= start_date`, `budget_cents >= 0`, `currency` ISO 3 lettres, `description`, `deleted_at`) + index `idx_trips_owner_active`, `idx_trips_dates_active`
   - `trip_members` (`trip_id`, `user_id`, `role IN ('OWNER','MEMBER')`, `status IN ('ACTIVE','LEFT')`, `joined_at`, `left_at`) + index `idx_trip_members_user_active`
2. [200_aya.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/200_aya.sql) :
   - `contacts` (`user_id`, `contact_user_id`, contrainte `user_id <> contact_user_id`) + index `idx_contacts_contact_user_id`
   - `invitations` (`id`, `trip_id`, `email`, `invited_by`, `status IN ('PENDING','ACCEPTED','REFUSED','CANCELLED')`, `expires_at`, `responded_at`) + index `idx_invitations_trip_status`, `idx_invitations_email_lower_status`
3. [300_malak.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/300_malak.sql) :
   - `expenses` (`id`, `trip_id`, `paid_by`, `created_by`, `label`, `category`, `amount_cents > 0`, `expense_date`, `deleted_at`) + index partiels `idx_expenses_trip_active_date`, `idx_expenses_trip_active_category`
   - `expense_shares` (`expense_id`, `user_id`, `share_cents >= 0`) + index `idx_expense_shares_user_id`
   - `payments` (`id`, `trip_id`, `from_user`, `to_user`, `amount_cents > 0`, `type IN ('PAYMENT','REIMBURSEMENT')`, `note`, `created_at`, `cancelled_at`, contrainte `from_user <> to_user`) + index `idx_payments_trip_created`
   - `finance_outbox` (`id`, `event JSONB`, `created_at`, `processed_at`) + index partiel `idx_finance_outbox_pending` (`WHERE processed_at IS NULL`)

### 2.2 Collections MongoDB (3 collections, validateur `$jsonSchema` `strict` / `error`)

1. [100_inas.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/100_inas.js) — `trip_details` : index unique `uq_trip_details_tripId` (`{ tripId: 1 }`).
2. [200_aya.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/200_aya.js) — `itineraries` : index `idx_itineraries_tripId` (`{ tripId: 1 }`), validation stricte des sous-documents `steps[]`, `activities[]`, `notes[]` et `version >= 1`.
3. [300_malak.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/300_malak.js) — `finance_journal` : index unique `uq_finance_journal_eventId` (`{ eventId: 1 }`) et index de tri `idx_finance_journal_tripId_at` (`{ tripId: 1, at: -1 }`).

### 2.3 Clés et TTL Redis

| Préfixe | Contenu | TTL | Usage |
| :--- | :--- | :--- | :--- |
| `sess:{token}` | `userId` | `7200` s (glissant) | Authentification via cookie `sid` (`requireAuth`) |
| `rl:login:{email}` | Compteur d'échecs | `900` s | Limitation anti-bruteforce (5 tentatives max → `429`) |
| `inv:{code}` / `inv:rev:{id}` | `invitationId` / `code` | `3600`–`604800` s | Codes d'invitation temporaires M3 et annulation |
| `cache:trip:{tripId}` | Détail agrégé voyage | `300` s | Lecture rapide M2, invalidé sur édition/suppression/membre |
| `cache:itin:{tripId}` | Itinéraires triés | `300` s | Lecture rapide M4, invalidé à chaque écriture |
| `cache:balances:{tripId}` | Agrégats & soldes M5/M6 | `120` s | Lecture `/summary` et `/balances`, invalidé après dépense/paiement/retrait |
| `idem:{userId}:{key}` | État `PENDING`/`DONE` + hash payload + DTO | `600` s | Unicité des paiements `POST /payments` |

### 2.4 Flux de communication entre bases (orchestration Express)

- **Aucune liaison directe entre PostgreSQL, MongoDB et Redis.**
- **Corrélation :** UUID v4 partagés (`tripId`, `userId`, `eventId`).
- **Lecture avec cache (`M2`, `M4`, `M5`) :** contrôle session Redis (`requireAuth`) + droits PG (`requireMember`) → lecture cache Redis → si miss ou panne Redis, lecture source de vérité (PG/Mongo) → alimentation Redis.
- **Écriture avec invalidation :** écriture confirmée sur la source de vérité (PG et/ou MongoDB) → `DEL` de la clé `cache:*` concernée.
- **Cohérence financière (`M6`) :** paiement + événement enregistrés dans la même transaction PG (`payments` + `finance_outbox`) → après `COMMIT`, invalidation `cache:balances:{tripId}` et écriture idempotente dans MongoDB `finance_journal` ; en cas de panne MongoDB, reprise fiable via [replay-outbox.js](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/replay-outbox.js).

---

## 3. Sécurité multi-couches

### 3.1 Moindre privilège sur les trois SGBD

- **PostgreSQL ([900_roles.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/900_roles.sql), [910](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/910_grants.sql), [920](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/920_grants.sql), [930_grants.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/930_grants.sql)) :**
  - `safetrip_owner` : propriétaire des 9 tables (DDL uniquement).
  - `safetrip_app` (compte du backend) : `SELECT, INSERT, UPDATE` sur toutes les tables ; **`DELETE` physique limité uniquement** à `contacts` et `expense_shares` (refusé sur `users`, `trips`, `trip_members`, `invitations`, `expenses`, `payments`, `finance_outbox` ; aucun droit `CREATE`/`DROP`/superuser).
  - `safetrip_readonly` : `SELECT` uniquement.
  - `safetrip_repl` : `REPLICATION` uniquement (sans connexion applicative sur `safetrip`).
- **MongoDB ([000_roles.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/000_roles.js)) :**
  - `mongoAdmin` (`admin`) séparé de l'application ; `safetrip_app` limité à `readWrite` sur `safetrip` ; `safetrip_reader` limité à `read` sur `safetrip`.
- **Redis ([users.acl.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/users.acl.template), [sentinel.conf.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/sentinel.conf.template)) :**
  - Utilisateur `default` désactivé (`off`).
  - `safetrip_app` limité aux préfixes `~sess:* ~rl:* ~inv:* ~cache:* ~idem:*` et commandes non destructrices (`FLUSHALL`, `FLUSHDB`, `CONFIG`, `KEYS` refusés avec `NOPERM`).
  - `monitor` (lecture état `INFO`, `PING`, `ROLE`), `repl` (`PSYNC`, `REPLCONF`), `sentinel_ctrl` (quorum Sentinel sans accès aux clés `resetkeys` et limité à `&__sentinel__:hello`), et mot de passe Sentinel `requirepass` séparé.

### 3.2 Sessions, RBAC applicatif, idempotence et erreurs HTTP

- **Authentification :** mots de passe hachés via `bcrypt` (10 rounds, jamais exposés en réponse), jeton aléatoire 32 octets en cookie `HttpOnly`, `SameSite=Strict`.
- **RBAC applicatif ([requireMember.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/middleware/requireMember.js), services M1–M6) :**
  - Seuls les membres `ACTIVE` d'un voyage non supprimé accèdent aux routes `:tripId` (`403` si `LEFT` ou étranger, `404` si inexistant/supprimé).
  - Modification/suppression de voyage, retrait d'un participant et envoi/annulation d'invitation réservés à `OWNER`.
  - Modification/suppression de note ou dépense limitée à l'auteur ou `OWNER` ; annulation de paiement limitée à l'émetteur (`from_user`) ou `OWNER`.
- **Protection XSS & JSON :** échappement systématique côté frontend (`SafeTripDom.escapeHtml`) et enveloppe d'erreur centralisée ([errorHandler.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/middleware/errorHandler.js)) retournant `{ "error": { "code", "message" } }` sans fuite de stack SQL pour `400`, `401`, `403`, `404`, `409`, `429` et `503`.
- **Mode dégradé `503` :** PostgreSQL requis au démarrage ; si Redis est en panne, les opérations dépendant de la sécurité (`login`, `logout`, `requireAuth`, `/invitations`, `POST /payments` idempotence) renvoient `503`, tandis que les caches `cache:*` basculent vers la source de vérité ; si MongoDB est en panne, `GET /trips/:id` dégrade gracieusement (`detailsUnavailable: true`) et `POST`/`DELETE /payments` commitent en PostgreSQL tout en laissant l'outbox prête pour replay (`GET /history` et écritures `itineraries` renvoyant `503`).

---

## 4. Haute Disponibilité (Module 7) — Topologies et résultats vérifiés

> **Important :** les piles HA fonctionnent sur une seule machine (~2,78 GiB RAM Docker). Démarrer une seule pile HA à la fois et l'arrêter proprement après démonstration.

### 4.1 PostgreSQL 16 (`IN-08` — Primary / Standby streaming)

- **Configuration :** [docker/ha/compose.postgres.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.postgres.yml) + [scripts/pg-ha-primary-init.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/pg-ha-primary-init.sh) (`pg-primary` sur `:5443`, `pg-replica` initialisé par `pg_basebackup -R` sur `:5444`, rôle `safetrip_repl`).
- **Procédure de test et failover :**
  1. `docker compose --env-file .env -f docker/ha/compose.postgres.yml up -d --wait`
  2. Vérifier `pg_stat_replication` (`streaming`) et `pg_is_in_recovery()` (`t` sur standby, écritures refusées).
  3. Simuler panne : `docker compose --env-file .env -f docker/ha/compose.postgres.yml stop pg-primary`
  4. Promouvoir manuellement le réplica : `SELECT pg_promote();` puis vérifier `pg_is_in_recovery() = f` et écriture sous `SET ROLE safetrip_app`.
- **Résultats réels mesurés :** `~39 MiB` consommés, réplication `streaming` synchrone LSN `0/30543A8`, lecture préservée après arrêt du primaire, promotion manuelle réussie et écriture validée ([13-postgres-ha-replication-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/13-postgres-ha-replication-and-failover.txt)).

### 4.2 MongoDB 7 (`AY-09` — Replica Set `rs0` à 3 nœuds)

- **Configuration :** [docker/ha/compose.mongo.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.mongo.yml) + [scripts/mongo-ha-entrypoint.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/mongo-ha-entrypoint.sh) (`mongo-1`, `mongo-2`, `mongo-3` sur `:27021..27023`, keyfile partagé non commité, `--wiredTigerCacheSizeGB 0.25`).
- **Procédure de test et failover :**
  1. `docker compose --env-file .env -f docker/ha/compose.mongo.yml up -d --wait`
  2. Vérifier `rs.status()` (`mongo-1 PRIMARY`, `mongo-2`/`mongo-3 SECONDARY`), écriture `safetrip_app` (`w: 'majority'`), refus `safetrip_reader`.
  3. Simuler panne : `docker compose --env-file .env -f docker/ha/compose.mongo.yml stop mongo-1`
  4. Vérifier l'élection automatique via `rs.status()` et la continuité d'écriture avec `writeConcern: { w: 2 }`, puis redémarrer `mongo-1` pour vérifier la resynchronisation.
- **Résultats réels mesurés :** `~534 MiB` au total sur les 3 nœuds, élection automatique de `mongo-2:27017` en `PRIMARY`, écriture/mise à jour validée post-bascule, puis rattrapage automatique de `mongo-1` en `SECONDARY` ([14-mongodb-ha-replicaset-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/14-mongodb-ha-replicaset-and-failover.txt)).

### 4.3 Redis 7.4 (`MA-08` — Master / Replica / 3 Sentinels)

- **Configuration :** [docker/ha/compose.redis.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.redis.yml) + [scripts/redis-ha-entrypoint.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/redis-ha-entrypoint.sh) + [sentinel.conf.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/sentinel.conf.template) (`redis-master` `172.25.0.10:16379`, `redis-replica` `172.25.0.11:16380`, `redis-sentinel-1..3` `172.25.0.21..23:26379..26381`, quorum `2`).
- **Procédure de test et failover :**
  1. `docker compose --env-file .env -f docker/ha/compose.redis.yml up -d --wait`
  2. Vérifier `INFO replication`, `SENTINEL masters`, ACL et connexion du backend via `REDIS_SENTINELS`.
  3. Simuler panne : `docker compose --env-file .env -f docker/ha/compose.redis.yml stop redis-master`
  4. Vérifier promotion automatique du réplica, continuité des requêtes HTTP du backend sans redémarrage, puis `start redis-master` pour réintégration en `role:slave`.
- **Résultats réels mesurés :** `~23,4 MiB` consommés, réplication `lag=0`, refus ACL (`NOAUTH`/`NOPERM`/`READONLY`), quorum `3/2` et promotion automatique en **`5,03 s`** (`+switch-master`), continuité applicative complète (`200` `/api/health`, session `sid` conservée, `PUT`/`GET`/`DELETE` trip et `logout`), réintégration de l'ancien master en `12 s` ([18-redis-ha-sentinel-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/18-redis-ha-sentinel-and-failover.txt)).
