# SafeTrip

Plateforme web collaborative de gestion de voyages développée en Node.js 22 / Express, HTML / CSS / JavaScript / Bootstrap 5, reposant sur exactement trois SGBD distincts : **PostgreSQL 16**, **MongoDB 7 (Replica Set `rs0`)** et **Redis 7.4**.

---

## 1. Présentation du projet et répartition des modules

SafeTrip permet à un groupe de voyageurs de créer des voyages, gérer les participants et invitations, construire des itinéraires jour par jour, suivre les dépenses partagées et régler les remboursements avec traçabilité financière.

| Module | Périmètre | Responsable | Pages Frontend |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Socle Express, middlewares, connexion 3 bases, Docker | Commun | [index.html](frontend/index.html) |
| **M1 (`IN-01`, `IN-02`)** | Authentification, sessions Redis, limitation `429`, profil | Inas | [auth.html](frontend/auth.html), [profile.html](frontend/profile.html) |
| **M2 (`IN-03`–`IN-06`)** | CRUD voyages (PG), détails évolutifs (MongoDB), cache Redis | Inas | [dashboard.html](frontend/dashboard.html), [trips.html](frontend/trips.html), [trip-form.html](frontend/trip-form.html), [trip.html](frontend/trip.html) |
| **M3 (`AY-01`–`AY-04`)** | Contacts, codes d'invitation TTL Redis, participants `ACTIVE`/`LEFT` | Aya | [members.html](frontend/members.html) |
| **M4 (`AY-05`–`AY-07`)** | Itinéraires, étapes, activités, notes, verrouillage optimiste `409`, cache Redis | Aya | [itinerary.html](frontend/itinerary.html) |
| **M5 (`MA-01`–`MA-03`)** | Dépenses, répartition `EQUAL`/`CUSTOM` en centimes, budget, soldes | Malak | [expenses.html](frontend/expenses.html) |
| **M6 (`MA-04`–`MA-06`)** | Paiements, remboursements, verrou `pg_advisory_xact_lock`, idempotence Redis, Outbox → MongoDB | Malak | [payments.html](frontend/payments.html) |
| **M7 & M8** | Privilèges moindre privilège, réplication/HA (PG, Mongo, Redis Sentinel), tests, preuves | Inas, Aya, Malak | — |

---

## 2. Architecture générale

```text
Navigateur (HTML5 · CSS3 · JS · Bootstrap 5 — same-origin)
   │  REST / JSON + Cookie HttpOnly SameSite=Strict (sid)
   ▼
Backend Node.js 22 + Express (backend/src/)
   │  Pipeline : Route → Middleware → Controller → Service → Repository
   ├──► PostgreSQL 16 (driver: pg, sans ORM)
   │      Source de vérité relationnelle, transactions ACID, contraintes, soldes
   ├──► MongoDB 7 (driver: mongodb)
   │      Documents structurés : trip_details, itineraries, finance_journal
   └──► Redis 7.4 (driver: ioredis)
          Sessions (sess:*), rate limit (rl:*), invitations (inv:*), caches (cache:*), idempotence (idem:*)
```

**Principes d'architecture :**
- Aucune base de données ne communique directement avec une autre : le backend Express orchestre toute la cohérence via les identifiants UUID v4 `userId` et `tripId`.
- Aucun SQLite, aucun ORM : requêtes SQL paramétrées (`pg`), opérations natives MongoDB (`mongodb`) et commandes `ioredis` explicites.
- Le compte applicatif (`safetrip_app`) ne dispose jamais de privilèges super-utilisateur (`postgres`, `admin`, `default` Redis désactivé).
- Voir le détail complet dans [docs/architecture-bdd-securite-ha.md](docs/architecture-bdd-securite-ha.md) et [docs/api/architecture.md](docs/api/architecture.md).

---

## 3. Technologies et structure du dépôt

- **Backend :** Node.js `>=22.0.0`, CommonJS, `express ^4.21.2`, `pg ^8.23.1`, `mongodb ^8.0.0`, `ioredis ^6.2.0`, `bcrypt ^6.0.0`, `dotenv ^16.4.7`
- **Frontend :** HTML5, CSS3, JavaScript vanilla, Bootstrap `5.3.3`
- **Infrastructure :** Docker Compose, PostgreSQL `16`, MongoDB `7`, Redis `7.4`

```text
SafeTrip/
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   ├── src/
│   │   ├── config/          # env.js, postgres.js, mongodb.js, redis.js (dont Sentinel)
│   │   ├── middleware/      # errorHandler.js, requireAuth.js, requireMember.js
│   │   ├── modules/         # auth/, trips/, members/, itinerary/, finance/
│   │   └── utils/           # cache.js, cookies.js, errors.js, validators.js
│   └── tests/               # core/, inas/, aya/, malak/
├── database/
│   ├── postgres/            # 000..300 SQL + 900..930 rôles et privilèges
│   ├── mongo/               # 000_roles.js + 100..300 validateurs & index
│   └── redis/               # users.acl.template, sentinel.conf.template
├── docker/ha/               # compose.postgres.yml, compose.mongo.yml, compose.redis.yml
├── docs/
│   ├── api/                 # common-contract.md, architecture.md, inas-m1-m2.md, aya-m3-m4.md, malak-m5-m6.md
│   ├── securite/            # access-control.md
│   └── preuves/             # README.md, logs/, screenshots/
├── frontend/                # 11 pages HTML + css/ + js/{common,inas,aya,malak}/
├── postman/                 # SafeTrip.postman_collection.json
└── scripts/                 # Entrypoints Docker/HA, create-fixture.js, replay-outbox.js
```

---

## 4. Prérequis

- **Docker Engine** et **Docker Compose v2** (avec daemon actif ; testé sous WSL2 avec ~2,78 GiB de mémoire allouée).
- **Node.js `>= 22.0.0`** et **npm** (nécessaires si vous lancez le backend ou les tests `node --test` depuis la machine hôte).

---

## 5. Installation et configuration

1. Copier le modèle d'environnement à la racine du projet :
   ```powershell
   Copy-Item .env.example .env
   ```
2. Éditer `.env` en remplaçant **toutes** les valeurs `replace_with_*` par des secrets locaux forts (ne jamais commiter `.env`, et éviter les espaces/caractères de contrôle dans les mots de passe Redis ACL).
3. Vérifier l'adaptation des ports hôtes si vous exécutez le backend depuis la machine hôte (hors conteneur) contre les bases Docker Compose :
   - Par défaut, [docker-compose.yml](docker-compose.yml) expose sur `127.0.0.1` :
     - PostgreSQL : port hôte `5433` → conteneur `5432`
     - MongoDB (`rs0`) : port hôte `27018` → conteneur `27017`
     - Redis (ACL + AOF) : port hôte `6379` → conteneur `6379`
   - Pour lancer le backend/tests depuis l'hôte, utiliser `PGHOST=localhost`, `PGPORT=5433`, `MONGO_URI=mongodb://safetrip_app:<pwd>@localhost:27018/safetrip?directConnection=true&authSource=safetrip`, `REDIS_HOST=localhost`, `REDIS_PORT=6379`.
   - En mode conteneurisé (`--profile app`), `docker-compose.yml` injecte automatiquement `PGHOST=postgres`, `PGPORT=5432`, `mongo:27017/?replicaSet=rs0` et `REDIS_HOST=redis` sur le réseau interne `safetrip-net`.

> **Remarque importante sur les scripts d'initialisation :** Docker n'exécute automatiquement `/docker-entrypoint-initdb.d/` que lorsque les volumes de données sont vides au premier démarrage. Si vous modifiez les scripts SQL/Mongo après coup, appliquez-les explicitement sans détruire vos volumes existants.

4. Installer les dépendances backend (uniquement requis pour l'exécution locale ou les tests sur l'hôte) :
   ```powershell
   npm install --prefix backend
   ```

---

## 6. Lancement de l'application

### Option A — Pile complète conteneurisée (`--profile app`)

```powershell
docker compose --env-file .env --profile app up -d --build --wait
docker compose --env-file .env --profile app ps
```

Ouvrir ensuite `http://127.0.0.1:3000` dans votre navigateur (`GET /api/health` vérifie l'état des 3 bases).

### Option B — Bases dans Docker + Backend Node.js en local

```powershell
docker compose --env-file .env up -d --wait
npm start --prefix backend
# Ou en développement avec rechargement automatique :
npm run dev --prefix backend
```

### Rejeu de l'outbox financière (PostgreSQL → MongoDB)

En cas d'indisponibilité temporaire de MongoDB lors d'un paiement/annulation M6, les événements restent enregistrés dans `finance_outbox` (`processed_at IS NULL`) et se rejouent de manière idempotente :

```powershell
node scripts/replay-outbox.js
```

---

## 7. Comptes et rôles de démonstration (sans secrets en clair)

Aucun mot de passe réel n'est stocké dans le dépôt. Pour créer des utilisateurs et données initiales en environnement local :

- **Via l'interface web ou l'API :** ouvrir `http://127.0.0.1:3000/auth.html` (`POST /api/auth/register` puis `POST /api/auth/login`). Le créateur d'un voyage obtient automatiquement le rôle `OWNER` ; les utilisateurs invités puis acceptés obtiennent le rôle `MEMBER`.
- **Via le script de fixtures :**
  ```powershell
  node scripts/create-fixture.js
  ```
  Ce script génère un mot de passe aléatoire à l'exécution (`crypto.randomBytes`) sans l'exposer, crée/met à jour dans PostgreSQL, MongoDB et Redis :
  - `inas.demo@safetrip.local` — rôle **`OWNER`** sur le voyage *« Séjour Atlas (Fixture) »* ;
  - `aya.demo@safetrip.local` — rôle **`MEMBER`** actif ;
  - `malak.demo@safetrip.local` — rôle **`MEMBER`** actif ;
  - ainsi que le document `trip_details` dans MongoDB et des sessions `sess:*` temporaires dans Redis.

---

## 8. Lancement des tests

Les tests d'intégration s'exécutent avec le runner natif Node.js contre les trois bases Docker démarrées (`postgres`, `mongo`, `redis` en état `healthy`) :

```powershell
npm test --prefix backend
```

**Suites vérifiées (`17/17` PASS sur `5` suites) :**
- [backend/tests/core/core.test.js](backend/tests/core/core.test.js) (`6` tests) : santé `/api/health`, pages statiques HTML M1–M6, erreurs `400`/`401`/`403`/`404`.
- [backend/tests/inas/auth-trips.test.js](backend/tests/inas/auth-trips.test.js) (`3` tests) : M1/M2 (inscription, conflit e-mail, rate limit `429`, profil, voyages, `trip_details` MongoDB, cache Redis, soft delete, RBAC `OWNER`).
- [backend/tests/aya/members-itinerary.test.js](backend/tests/aya/members-itinerary.test.js) (`2` tests) : M3/M4 (contacts, invitations Redis TTL, statut `LEFT`, itinéraires imbriqués, conflit `version` `409`, tri, RBAC notes).
- [backend/tests/malak/finance.test.js](backend/tests/malak/finance.test.js) (`3` tests) : M5 (répartition égale par `userId ASC` avec reste, personnalisée, `SUM(netCents) === 0`, cache `cache:balances:*` TTL 120 s et invalidation, RBAC, rollback, soft delete, isolation inter-voyages).
- [backend/tests/malak/payments.test.js](backend/tests/malak/payments.test.js) (`3` tests) : M6 (paiements/remboursements, plafond de dette `409`, annulation `OWNER`/émetteur vs `403`, idempotence `Idempotency-Key` concurrente et conflit `409`, panne Redis `503`, panne MongoDB + replay CLI `scripts/replay-outbox.js`, historique trié décroissant).

**Collection Postman :** [postman/SafeTrip.postman_collection.json](postman/SafeTrip.postman_collection.json) couvre le noyau et les modules M1 à M6 (cas nominaux et négatifs).

---

## 9. Topologies Haute Disponibilité (Module 7)

> **Contrainte mémoire (`~2,78 GiB` sous Docker Desktop WSL2) :** exécuter chaque pile HA **indépendamment** et l'arrêter proprement (`stop`) avant de tester une autre pile HA.

| Base | Fichier Compose | Topologie | Documentation & preuve |
| :--- | :--- | :--- | :--- |
| **PostgreSQL 16** | [docker/ha/compose.postgres.yml](docker/ha/compose.postgres.yml) | Primaire + Standby streaming (`pg_promote()` manuel) | [docs/preuves/logs/13-postgres-ha-replication-and-failover.txt](docs/preuves/logs/13-postgres-ha-replication-and-failover.txt) |
| **MongoDB 7** | [docker/ha/compose.mongo.yml](docker/ha/compose.mongo.yml) | Replica Set `rs0` à 3 nœuds + keyfile (élection auto) | [docs/preuves/logs/14-mongodb-ha-replicaset-and-failover.txt](docs/preuves/logs/14-mongodb-ha-replicaset-and-failover.txt) |
| **Redis 7.4** | [docker/ha/compose.redis.yml](docker/ha/compose.redis.yml) | 1 Master + 1 Replica + 3 Sentinels (`quorum = 2`, ACL) | [docs/preuves/logs/18-redis-ha-sentinel-and-failover.txt](docs/preuves/logs/18-redis-ha-sentinel-and-failover.txt) |

---

## 10. Arrêt propre des services

Pour arrêter l'application tout en **préservant intégralement** les volumes et données :

```powershell
docker compose --env-file .env --profile app stop
# Si une pile HA est active :
docker compose --env-file .env -f docker/ha/compose.redis.yml stop
```

> **Attention :** n'utilisez **jamais** `docker compose down -v` en environnement de travail contenant des données à conserver (l'option `-v` supprime définitivement tous les volumes).

---

## 11. Documentation détaillée

- [docs/architecture-bdd-securite-ha.md](docs/architecture-bdd-securite-ha.md) — Synthèse des 3 bases, sécurité multi-couches et haute disponibilité
- [docs/configuration.md](docs/configuration.md) — Politique de configuration `.env`, pools et authentification Sentinel
- [docs/api/common-contract.md](docs/api/common-contract.md) — Contrats JSON, statuts HTTP, UUID v4 et centimes
- [docs/api/architecture.md](docs/api/architecture.md) — Pipeline backend 5 couches et responsabilités SGBD
- [docs/api/inas-m1-m2.md](docs/api/inas-m1-m2.md) — Documentation technique Lot Inas (M1, M2, M7 PG)
- [docs/api/aya-m3-m4.md](docs/api/aya-m3-m4.md) — Documentation technique Lot Aya (M3, M4, M7 Mongo)
- [docs/api/malak-m5-m6.md](docs/api/malak-m5-m6.md) — Documentation technique Lot Malak (M5, M6, M7 Redis HA)
- [docs/securite/access-control.md](docs/securite/access-control.md) — Politique RBAC applicative et moindre privilège
- [docs/preuves/README.md](docs/preuves/README.md) — Journal des preuves techniques et checklist des captures d'écran
