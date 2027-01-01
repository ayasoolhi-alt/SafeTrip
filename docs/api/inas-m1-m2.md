# Documentation Technique — Lot Inas (M1, M2, M7 PostgreSQL, M8)

Ce document décrit les modules assignés à **Inas** dans le projet SafeTrip, leur implémentation sur les trois moteurs (PostgreSQL, MongoDB, Redis), l'interface frontend associée, l'architecture haute disponibilité PostgreSQL et les dépendances avec Aya et Malak.

---

## 1. Périmètre et responsabilités

| Module / Tâche | Libellé | Responsabilité principale |
| :--- | :--- | :--- |
| **M1 (`IN-01`, `IN-02`)** | Authentification & Profil utilisateur | Inscription, hachage `bcrypt`, limitation des tentatives Redis, session par cookie `sid`, déconnexion, lecture/modification du profil (`name`, `phone`). |
| **M2 (`IN-03`–`IN-06`)** | Voyages & Détails complémentaires | CRUD complet des voyages en PostgreSQL (avec création atomique du membre `OWNER`), détails évolutifs en MongoDB (`trip_details`), mise en cache Redis (`cache:trip:{tripId}`), filtrage `upcoming`/`past`/`all`, suppression logique (`deleted_at`), pages d'accueil/dashboard/voyages responsives. |
| **M7 (`IN-07`, `IN-08`)** | Sécurité & HA PostgreSQL | Rôles et privilèges PostgreSQL à moindre privilège ([database/postgres/900_roles.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/900_roles.sql), [910_grants.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/910_grants.sql)) et réplication streaming primaire/secondaire ([docker/ha/compose.postgres.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.postgres.yml)). |
| **M8 (`IN-09`)** | Tests, Postman & Preuves | Suite d'intégration [auth-trips.test.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/tests/inas/auth-trips.test.js), section Postman dédiée ([SafeTrip.postman_collection.json](file:///c:/Users/ayaso/Desktop/SafeTrip/postman/SafeTrip.postman_collection.json)) et preuves associées. |

---

## 2. Module M1 — Authentification & Profil

### 2.1 Endpoints REST ([auth.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/auth/auth.routes.js))

| Méthode & Route | Auth | Validation / Logique | Bases utilisées | Codes HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/auth/register` | Publique | `name` (1–120), e-mail normalisé, `password` (8–200), hachage `bcrypt` (`BCRYPT_ROUNDS = 10`). | PostgreSQL (`users`) | `201`, `400`, `409` |
| `POST /api/auth/login` | Publique | Blocage Redis après 5 échecs (`LOGIN_MAX_ATTEMPTS = 5`, fenêtre `900` s) ; génère token 32 octets (`base64url`) et pose cookie `HttpOnly`, `SameSite=Strict`. | PostgreSQL + Redis | `200`, `400`, `401`, `429`, `503` |
| `POST /api/auth/logout` | `requireAuth` | Supprime `sess:{token}` et efface le cookie `sid`. | Redis | `204`, `401`, `503` |
| `GET /api/users/me` | `requireAuth` | Retourne `{ id, name, email, phone }` sans jamais exposer `password_hash`. | PostgreSQL | `200`, `401`, `404` |
| `PUT /api/users/me` | `requireAuth` | Met à jour `name` et `phone` (`""` converti en `NULL`). | PostgreSQL | `200`, `400`, `401`, `404` |

### 2.2 Clés Redis (M1)

- `sess:{token}` : identifiant `userId` avec TTL configurable (`SESSION_TTL_SECONDS`, défaut `7200` s), rafraîchi à chaque appel authentifié dans [requireAuth.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/middleware/requireAuth.js).
- `rl:login:{email}` : compteur incrémental d'échecs (`INCR` + `EXPIRE 900`), remis à zéro en cas de connexion réussie.

---

## 3. Module M2 — Voyages & Détails MongoDB

### 3.1 Endpoints REST ([trips.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/trips/trips.routes.js))

Toutes les routes `/api/trips*` exigent `requireAuth` ; les routes ciblant `:tripId` utilisent `requireMember()` ou `requireMember('OWNER')`.

| Méthode & Route | Droit requis | Règles métier & comportement | Bases utilisées | Codes HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/trips` | Utilisateur authentifié | Filtre `period` (`all`, `upcoming`, `past`), `page`, `limit`, ne renvoie que les voyages non supprimés où l'utilisateur est `ACTIVE`. Retourne `{ data, page, total }`. | PostgreSQL | `200`, `400`, `401` |
| `POST /api/trips` | Utilisateur authentifié | Transaction PostgreSQL (`BEGIN` / `COMMIT`) créant le voyage dans `trips` **et** le créateur en `OWNER` (`ACTIVE`) dans `trip_members`. Contrôle `endDate >= startDate`, `budgetCents >= 0`, `currency` ISO 4217 (défaut `MAD`). | PostgreSQL | `201`, `400`, `401` |
| `GET /api/trips/:tripId` | `ACTIVE` (`OWNER` ou `MEMBER`) | Lecture prioritaire du cache Redis `cache:trip:{tripId}` (`TTL = 300` s). En cas de *cache miss* : lecture `trips` (PostgreSQL) puis `trip_details` (MongoDB). Si MongoDB échoue, retourne le voyage SQL avec `details: null` et `detailsUnavailable: true` sans mise en cache. | PostgreSQL + MongoDB + Redis | `200`, `401`, `403`, `404` |
| `PUT /api/trips/:tripId` | `OWNER` | Met à jour les champs principaux du voyage puis invalide `cache:trip:{tripId}`. | PostgreSQL + Redis | `200`, `400`, `401`, `403`, `404` |
| `DELETE /api/trips/:tripId` | `OWNER` | Suppression logique (`UPDATE trips SET deleted_at = NOW()`) sans `DELETE` SQL physique, suivie d'invalidation `cache:trip:{tripId}`. | PostgreSQL + Redis | `204`, `401`, `403`, `404` |
| `PUT /api/trips/:tripId/details` | `OWNER` | Valide `tags[]`, `practicalInfo.{transport, hebergement}`, `checklist[{label, done}]`, effectue un `updateOne(..., { upsert: true })` dans MongoDB (`trip_details`) puis invalide `cache:trip:{tripId}`. Renvoie `503` si MongoDB est indisponible. | MongoDB + Redis | `200`, `400`, `401`, `403`, `503` |

### 3.2 Schémas et index associés

- **PostgreSQL** ([000_core.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/000_core.sql), [100_inas.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/100_inas.sql)) :
  - `users`, `trips`, `trip_members`.
  - Index partiel `idx_trips_dates_active ON trips (start_date, end_date) WHERE deleted_at IS NULL` pour accélérer `period=upcoming|past`.
- **MongoDB** ([100_inas.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/100_inas.js)) :
  - Collection `trip_details` soumise à un `$jsonSchema` strict (`tripId`, `tags`, `practicalInfo`, `checklist`) et index unique `uq_trip_details_tripId`.

---

## 4. Interfaces Frontend (Lot Inas)

| Page HTML | Contrôleur JS | Rôle principal |
| :--- | :--- | :--- |
| [index.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/index.html) | [navbar.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/common/navbar.js) | Page d'accueil responsive et orientation vers connexion/inscription/mes voyages. |
| [auth.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/auth.html) | [auth.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/auth.js) | Connexion et inscription avec gestion des erreurs `400`/`401`/`409`/`429`/`503`. |
| [dashboard.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/dashboard.html) | [dashboard.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/dashboard.js) | Synthèse des voyages à venir / passés et saisie/vérification de codes d'invitation (liés au module M3 d'Aya). |
| [profile.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/profile.html) | [profile.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/profile.js) | Consultation et mise à jour du profil (`name`, `phone`). |
| [trips.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/trips.html) | [trips.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/trips.js) | Liste paginée avec filtre `period` (`all`, `upcoming`, `past`) et badges `OWNER`/`MEMBER`. |
| [trip-form.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/trip-form.html) | [trip-form.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/trip-form.js) | Création de voyage et édition réservée à l'`OWNER` (alerte explicite et désactivation si un `MEMBER` accède en mode édition). |
| [trip.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/trip.html) | [trip.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/inas/trip.js) | Vue détaillée du voyage, édition des `trip_details` MongoDB (désactivée pour `MEMBER`), suppression logique `OWNER` et navigation vers Participants / Itinéraires. |

---

## 5. Module M7 & M8 — Privilèges et Haute Disponibilité PostgreSQL (`IN-07`, `IN-08`)

- **Sécurité (`IN-07`) :** l'application utilise exclusivement le rôle `safetrip_app` (aucun `DDL`, aucun super-utilisateur, aucun `DELETE` physique sur `trips`, `expenses`, `payments`). Les privilèges de schéma appartiennent à `safetrip_owner`, `safetrip_readonly` est limité à `SELECT` et `safetrip_repl` possède uniquement `REPLICATION` sans droit `CONNECT` applicatif.
- **Haute Disponibilité (`IN-08`) :** [docker/ha/compose.postgres.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.postgres.yml) et [scripts/pg-ha-primary-init.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/pg-ha-primary-init.sh) déploient un couple isolé `pg-primary` (`wal_level=replica`, `hot_standby=on`) + `pg-replica` (`pg_basebackup -R`) :
  - Démarrage : `docker compose --env-file .env -f docker/ha/compose.postgres.yml up -d`
  - Vérification réplication : `SELECT client_addr, state, sync_state FROM pg_stat_replication;` sur `pg-primary` et `SELECT pg_is_in_recovery();` sur `pg-replica`
  - Simulation de bascule manuelle : `docker compose --env-file .env -f docker/ha/compose.postgres.yml stop pg-primary` puis `SELECT pg_promote();` sur `pg-replica` (conformément au cahier des charges, section 20 : promotion manuelle sur PostgreSQL).
  - **Preuve d'exécution réelle :** testée avec succès (`pg_stat_replication` en `streaming`, rejet lecture seule sur standby, promotion `pg_promote(true, 30)` → `f`, écriture `safetrip_app` après bascule) dans [13-postgres-ha-replication-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/13-postgres-ha-replication-and-failover.txt).

---

## 6. Dépendances avec les autres membres de l'équipe

- **Avec Aya (M3/M4) :**
  - Les tables `users`, `trips` et `trip_members` créées en Phase 0 / M1–M2 sont partagées avec M3 (`invitations`, `contacts`, ajout/retrait `trip_members`) et servent au contrôle `requireMember` et aux bornes de dates d'étapes en M4.
  - Lorsqu'un utilisateur accepte une invitation (`members.service.js`), le cache `cache:trip:{tripId}` est invalidé côté M3.
- **Avec Malak (M5/M6 — dépendances signalées sans modification du lot Malak) :**
  - Le sous-menu de navigation du voyage ([navbar.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/common/navbar.js)) isole actuellement les onglets *Détails*, *Participants* et *Itinéraire* et reste prêt pour le branchement des onglets *Dépenses* et *Paiements* de Malak.
  - La suppression logique d'un voyage (`trips.deleted_at`) bloque l'accès aux modules M5/M6 via `requireMember` sans jamais exécuter de suppression en cascade ni appeler directement les services financiers.
  - En production HA complète, l'application s'appuie également sur la tolérance aux pannes Redis (HA Sentinel du lot `MA-08` de Malak) pour maintenir les sessions `sess:{token}` en cas de perte du nœud Redis primaire.
