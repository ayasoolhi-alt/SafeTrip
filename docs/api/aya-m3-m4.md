# Documentation Technique — Lot Aya (M3, M4, M7 MongoDB, M8)

Ce document décrit les modules assignés à **Aya** dans le projet SafeTrip, leur orchestration entre PostgreSQL, MongoDB et Redis, les pages frontend associées, l'architecture haute disponibilité MongoDB Replica Set à 3 nœuds et les dépendances avec Inas et Malak.

---

## 1. Périmètre et responsabilités

| Module / Tâche | Libellé | Responsabilité principale |
| :--- | :--- | :--- |
| **M3 (`AY-01`–`AY-04`)** | Participants & Invitations | Carnet de contacts utilisateur (`contacts`), génération de codes d'invitation temporaires stockés dans Redis avec TTL configurable (1 h à 168 h), vérification réservée au destinataire exact, acceptation/refus transactionnels, annulation par l'`OWNER`, retrait d'un membre (`LEFT`) en conservant `OWNER` non retirable. |
| **M4 (`AY-05`–`AY-07`)** | Itinéraires & Activités | CRUD complet sur la collection MongoDB `itineraries` (itinéraires, étapes datées, activités horodatées, notes collaboratives), tri chronologique automatique, contrôle de version optimiste (`version`, HTTP `409`), droits auteur/`OWNER` sur les notes, cache Redis `cache:itin:{tripId}` invalidé à chaque écriture. |
| **M7 (`AY-08`, `AY-09`)** | Sécurité & HA MongoDB | Rôles applicatifs MongoDB (`safetrip_app`, `safetrip_reader`) dans [000_roles.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/000_roles.js) et cluster Replica Set `rs0` à 3 nœuds avec keyfile ([docker/ha/compose.mongo.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.mongo.yml)). |
| **M8 (`AY-10`)** | Tests, Postman & Preuves | Suite d'intégration [members-itinerary.test.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/tests/aya/members-itinerary.test.js), dossiers M3/M4 dans [SafeTrip.postman_collection.json](file:///c:/Users/ayaso/Desktop/SafeTrip/postman/SafeTrip.postman_collection.json) et documentation/preuves MongoDB. |

---

## 2. Module M3 — Contacts, Participants & Invitations

### 2.1 Endpoints REST ([members.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/members/members.routes.js))

| Méthode & Route | Auth / Droit | Règles métier & comportement | Bases utilisées | Codes HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/contacts` | `requireAuth` | Liste les contacts enregistrés pour l'utilisateur courant. | PostgreSQL (`contacts`, `users`) | `200`, `401` |
| `POST /api/contacts` | `requireAuth` | Ajoute un utilisateur existant par e-mail ; refuse l'auto-ajout (`400`), l'e-mail inconnu (`404`) et le doublon (`409`). | PostgreSQL | `201`, `400`, `401`, `404`, `409` |
| `DELETE /api/contacts/:userId` | `requireAuth` | Supprime un contact du carnet personnel (`user_id = current_user`). | PostgreSQL | `204`, `400`, `401`, `404` |
| `GET /api/trips/:tripId/members` | `requireMember()` | Liste les participants `ACTIVE` du voyage (`OWNER` en tête). | PostgreSQL (`trip_members`, `users`) | `200`, `401`, `403`, `404` |
| `DELETE /api/trips/:tripId/members/:userId` | `requireMember('OWNER')` | Passe le statut du membre à `LEFT` (`left_at = NOW()`). Refuse de retirer l'`OWNER` (`409`). Invalide `cache:trip:{tripId}` et `cache:balances:{tripId}`. | PostgreSQL + Redis | `204`, `401`, `403`, `404`, `409` |
| `GET /api/trips/:tripId/invitations` | `requireMember('OWNER')` | Liste les invitations du voyage (`PENDING`, `ACCEPTED`, `REFUSED`, `CANCELLED`). | PostgreSQL (`invitations`) | `200`, `401`, `403`, `404` |
| `POST /api/trips/:tripId/invitations` | `requireMember('OWNER')` | Vérifie que l'e-mail n'est pas déjà membre `ACTIVE` (`409`), insère dans `invitations` et génère un code hexadécimal 10 caractères (`inv:{code}` + index inverse `inv:rev:{id}`) avec TTL `ttlHours * 3600` (1 à 168 h). Nettoie Redis en cas d'échec SQL (`ROLLBACK`). | PostgreSQL + Redis | `201`, `400`, `401`, `403`, `409`, `503` |
| `DELETE /api/trips/:tripId/invitations/:id` | `requireMember('OWNER')` | Passe une invitation `PENDING` à `CANCELLED` puis supprime `inv:{code}` et `inv:rev:{id}` dans Redis. | PostgreSQL + Redis | `204`, `400`, `401`, `403`, `404` |
| `POST /api/invitations/verify` | `requireAuth` | Lit `inv:{code}` dans Redis (`503` si Redis est down), vérifie en SQL l'état `PENDING`, l'expiration et la correspondance exacte de l'e-mail connecté (`403` si autre utilisateur), retourne le résumé du voyage. | Redis + PostgreSQL | `200`, `400`, `401`, `403`, `404`, `503` |
| `POST /api/invitations/accept` | `requireAuth` | Transaction PostgreSQL (`SELECT ... FOR UPDATE`) : marque l'invitation `ACCEPTED`, insère ou réactive le participant (`MEMBER`, `ACTIVE`), supprime les clés Redis `inv:{code}` et `inv:rev:{id}` (empêchant toute double acceptation) et invalide `cache:trip:{tripId}`. | Redis + PostgreSQL | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `POST /api/invitations/refuse` | `requireAuth` | Transaction PostgreSQL (`FOR UPDATE`) : marque l'invitation `REFUSED` et supprime les clés Redis `inv:{code}` / `inv:rev:{id}`. | Redis + PostgreSQL | `200`, `400`, `401`, `403`, `404`, `409`, `503` |

### 2.2 Schémas PostgreSQL & Clés Redis (M3)

- **PostgreSQL** ([200_aya.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/200_aya.sql)) :
  - `contacts (user_id, contact_user_id)` avec contrainte `chk_contacts_distinct (user_id <> contact_user_id)`.
  - `invitations` avec contrainte `status IN ('PENDING', 'ACCEPTED', 'REFUSED', 'CANCELLED')` et index sur `(trip_id, status)` et `(LOWER(email), status)`.
- **Redis :**
  - `inv:{code}` → `invitationId` avec TTL exact (`ttlHours * 3600`, défaut `24 h`).
  - `inv:rev:{invitationId}` → `code` avec même TTL pour permettre l'invalidation immédiate lors de `DELETE .../invitations/:id`.

---

## 3. Module M4 — Itinéraires, Étapes, Activités & Notes

### 3.1 Endpoints REST ([itinerary.routes.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/itinerary/itinerary.routes.js))

Toutes les routes requièrent `requireAuth` + `requireMember()` (`ACTIVE` dans PostgreSQL). Toute écriture invalide `cache:itin:{tripId}` après succès en base MongoDB.

| Méthode & Route | Droit spécifique | Validation & logique métier | Codes HTTP |
| :--- | :--- | :--- | :--- |
| `GET /api/trips/:tripId/itineraries` | Membre `ACTIVE` | Lecture cache `cache:itin:{tripId}` (`TTL = 300` s), sinon `find({ tripId })` dans MongoDB puis mise en cache. Retourne les étapes triées par `date` et activités triées par `start`. | `200`, `401`, `403`, `503` |
| `POST /api/trips/:tripId/itineraries` | Membre `ACTIVE` | Crée un document `{ tripId, title, steps: [], notes: [], version: 1 }`. | `201`, `400`, `401`, `403`, `503` |
| `PUT /api/trips/:tripId/itineraries/:itId` | Membre `ACTIVE` | Renomme l'itinéraire avec contrôle optionnel de `version` entière (`$inc: { version: 1 }`, `409` en cas de conflit). | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `DELETE /api/trips/:tripId/itineraries/:itId` | Membre `ACTIVE` | Supprime le document itinéraire (supporte `version` en corps JSON ou query string). | `204`, `400`, `401`, `403`, `404`, `409`, `503` |
| `POST .../steps` | Membre `ACTIVE` | Vérifie `date` dans `[trip.startDate, trip.endDate]` (issu de PostgreSQL), crée `stepId` UUID v4 et incrémente `version`. | `201`, `400`, `401`, `403`, `404`, `409`, `503` |
| `PUT .../steps/:stepId` | Membre `ACTIVE` | Modifie `date`, `title`, `place` via `arrayFilters` MongoDB avec vérification de dates et `version`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `DELETE .../steps/:stepId` | Membre `ACTIVE` | Retire l'étape (`$pull`) et incrémente `version`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `POST .../steps/:stepId/activities` | Membre `ACTIVE` | Valide format `HH:MM` (24 h) et `end > start`, ajoute `activityId` UUID v4 via `arrayFilters`. | `201`, `400`, `401`, `403`, `404`, `409`, `503` |
| `PUT .../steps/:stepId/activities/:activityId` | Membre `ACTIVE` | Met à jour `start`, `end`, `title`, `description` via doubles `arrayFilters` `[s, a]`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `DELETE .../steps/:stepId/activities/:activityId` | Membre `ACTIVE` | Retire l'activité de l'étape ciblée (`$pull`) et incrémente `version`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `POST .../notes` | Membre `ACTIVE` | Ajoute `{ noteId, authorId, text }` (`authorId = req.user.id`). | `201`, `400`, `401`, `403`, `404`, `409`, `503` |
| `PUT .../notes/:noteId` | Auteur ou `OWNER` | Refuse un autre `MEMBER` avec `403 FORBIDDEN`. Met à jour `text` via `arrayFilters`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |
| `DELETE .../notes/:noteId` | Auteur ou `OWNER` | Refuse un autre `MEMBER` avec `403 FORBIDDEN`. Retire la note via `$pull`. | `200`, `400`, `401`, `403`, `404`, `409`, `503` |

### 3.2 Schéma MongoDB (`itineraries`) ([200_aya.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/200_aya.js))

- Validateur `$jsonSchema` strict imposant `tripId`, `title`, `version` (`>= 1`), `steps[]` (avec sous-tableau `activities[]`) et `notes[]`.
- Index `idx_itineraries_tripId` sur `{ tripId: 1 }`.

---

## 4. Interfaces Frontend (Lot Aya)

| Page HTML | Contrôleur JS | Fonctionnalités UI |
| :--- | :--- | :--- |
| [members.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/members.html) | [members.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/aya/members.js) | Gestion autonome des contacts (même sans `tripId`), liste des participants actifs, retrait et gestion des invitations affichés/activés uniquement si l'utilisateur connecté est `OWNER`. |
| [itinerary.html](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/itinerary.html) | [itinerary.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/aya/itinerary.js) | Création, renommage et suppression d'itinéraires ; ajout/édition/suppression d'étapes, d'activités et de notes avec transmission du numéro de `version` courant ; contrôle de visibilité modifier/supprimer des notes pour l'auteur ou l'`OWNER`. |

---

## 5. Module M7 & M8 — Sécurité et Haute Disponibilité MongoDB (`AY-08`, `AY-09`)

- **Sécurité (`AY-08`) :** [database/mongo/000_roles.js](file:///c:/Users/ayaso/Desktop/SafeTrip/database/mongo/000_roles.js) sépare `mongoAdmin` (`admin`), `safetrip_app` (`readWrite` sur `safetrip` uniquement, sans `dropDatabase` ni `createUser`) et `safetrip_reader` (`read` sur `safetrip`).
- **Replica Set 3 nœuds (`AY-09`) :** [docker/ha/compose.mongo.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.mongo.yml) et [scripts/mongo-ha-entrypoint.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/mongo-ha-entrypoint.sh) orchestrent :
  - Un service d'initialisation unique `mongo-keyfile-init` produisant un keyfile partagé non commité dans Git ;
  - Trois nœuds `mongo-1` (priorité 2), `mongo-2` et `mongo-3` sur `rs0` (avec `--wiredTigerCacheSizeGB 0.25` par nœud pour compatibilité Docker `2,78 GiB`) ;
  - `mongo-rs-init` appelant `rs.initiate(...)` une fois les 3 nœuds sains ;
  - Test d'élection automatique attendu : `docker compose --env-file .env -f docker/ha/compose.mongo.yml stop mongo-1` puis consultation de `rs.status()` sur `mongo-2` ou `mongo-3`.
  - **Preuve d'exécution réelle :** testée avec succès (écriture `w: 'majority'` par `safetrip_app`, refus `safetrip_reader`, lecture secondaire, élection automatique de `mongo-2` en `PRIMARY`, mise à jour post-basculement et resynchronisation de `mongo-1`) dans [14-mongodb-ha-replicaset-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/14-mongodb-ha-replicaset-and-failover.txt).

---

## 6. Dépendances avec les autres membres de l'équipe

- **Avec Inas (Phase 0 / M1 / M2) :**
  - Dépend de l'authentification (`requireAuth`), des tables `users`/`trips`/`trip_members`, du contrôle `requireMember` et des dates `startDate`/`endDate` pour valider les étapes d'itinéraires.
  - Les invitations reçues se vérifient et s'acceptent/refusent également depuis `dashboard.html` (interface Inas).
- **Avec Malak (M5/M6 — dépendances signalées sans modification du lot Malak) :**
  - Lorsqu'un participant est retiré (`DELETE /api/trips/:tripId/members/:userId` → statut `LEFT`), [members.service.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/modules/members/members.service.js) conserve la ligne SQL pour préserver l'intégrité historique des dépenses/paiements M5–M6 et invalide la clé Redis `cache:balances:{tripId}` gérée par le module `finance`.
  - Le module `members` dépend de la disponibilité Redis pour créer, vérifier, accepter ou refuser les codes d'invitation (`503 UNAVAILABLE` en cas de panne Redis, couverte en HA par le lot `MA-08` Sentinel de Malak).
