# Journal des preuves techniques — SafeTrip

Ce répertoire rassemble les preuves horodatées (captures d'écran dans `screenshots/` et journaux texte dans `logs/`) générées tout au long de la mise en place et de la validation de SafeTrip.

---

## Étape 1 — Diagnostic du statut Docker Compose et de la boucle de redémarrage Redis

- **Titre de l'étape :** Diagnostic initial de l'environnement Docker Compose et analyse de l'échec de démarrage de Redis (`P0-03`).
- **Objectif :** Vérifier l'état des trois conteneurs (`postgres`, `mongo`, `redis`) après `docker compose up -d` et identifier la cause exacte du redémarrage en boucle de `safetrip-redis`.
- **Commande exécutée :**
  ```powershell
  docker compose ps -a
  docker compose logs --no-color --tail=100 redis
  ```
- **Explication de la commande :**
  - `docker compose ps -a` affiche l'état courant, le statut de santé (`healthy` / `Restarting`) et les ports exposés de tous les services Compose du projet.
  - `docker compose logs --no-color --tail=100 redis` récupère les 100 dernières lignes de journaux du conteneur `safetrip-redis` sans codes couleur ANSI afin de lire l'erreur exacte produite par `redis-server`.
- **Résultat obtenu :**
  - `safetrip-postgres` (`postgres:16`) : `Up 9 minutes (healthy)` sur `127.0.0.1:5433->5432/tcp`.
  - `safetrip-mongo` (`mongo:7`) : `Up 9 minutes (healthy)` sur `127.0.0.1:27018->27017/tcp`.
  - `safetrip-redis` (`redis:7.4`, version `7.4.12`) : `Restarting (1)`. Les journaux montrent l'erreur bloquante suivante à chaque cycle de démarrage :
    `Aborting Redis startup because of ACL errors: /tmp/users.acl:1 should start with user keyword followed by the username. /tmp/users.acl:2 should start with user keyword followed by the username.`
  - **Cause racine identifiée :** Le format de fichier `--aclfile` de Redis (`users.acl`) n'accepte ni lignes de commentaires commençant par `#` ni lignes vides : chaque ligne doit commencer par le mot-clé `user`. Les deux lignes d'en-tête `# ...` présentes dans `database/redis/users.acl.template` ont été copiées telles quelles dans `/tmp/users.acl`, provoquant le rejet aux lignes 1 et 2 (tandis que les lignes `user ...` suivantes ont été acceptées).
- **Preuve associée :**
  - Journaux texte capturés : [logs/01-docker-status.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/01-docker-status.txt) et [logs/01-redis-restart-logs.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/01-redis-restart-logs.txt).
  - Capture d'écran attendue (à capturer manuellement par l'utilisateur) : `screenshots/01-docker-status.png` *(les outils automatisés disponibles ne permettent pas de capturer une vraie fenêtre de terminal ou Docker Desktop)*.
- **Conclusion :**
  - PostgreSQL 16 et MongoDB 7 (Replica Set `rs0`) sont opérationnels et sains (`healthy`).
  - L'incident Redis provient uniquement des lignes de commentaires `#` présentes dans le fichier ACL généré `/tmp/users.acl`.
  - **Correctif sûr proposé (en attente de validation avant application) :**
    1. Filtrer automatiquement les lignes vides et les lignes commençant par `#` dans `scripts/redis-entrypoint-acl.sh` lors de la génération de `/tmp/users.acl` (`!/^[ \t]*(#|$)/` dans `awk`, compatible Debian `mawk`).
    2. Retirer également les lignes `#` de `database/redis/users.acl.template` afin que le modèle reste strictement conforme au format ACL natif de Redis 7.4.
    3. Recréer uniquement le conteneur `redis` (`docker compose up -d redis` sans supprimer aucun volume) puis vérifier l'état `healthy` et `PING` authentifié.

---

## Étape 2 — Correction de l'ACL Redis et vérification de l'état sain des trois services

- **Titre de l'étape :** Correction du modèle ACL Redis (`users.acl.template` / `redis-entrypoint-acl.sh`) et validation de santé des trois conteneurs (`P0-03`).
- **Objectif :** Résoudre l'erreur de syntaxe `--aclfile` empêchant le démarrage de `safetrip-redis`, redémarrer uniquement Redis sans supprimer aucun volume, et vérifier l'état `healthy` des trois moteurs.
- **Commande exécutée :**
  ```powershell
  docker compose up -d redis
  docker compose ps
  docker compose logs --no-color --tail=30 redis
  ```
- **Explication de la commande :**
  - Avant redémarrage, `scripts/redis-entrypoint-acl.sh` a été complété pour ignorer les lignes vides et les commentaires `#` (`if (line ~ /^[ \t]*(#|$)/) next`), et les deux lignes `#` ont été retirées de `database/redis/users.acl.template`.
  - `docker compose up -d redis` s'assure que seul le service `redis` est démarré/mis à jour sans toucher aux conteneurs `postgres` et `mongo` ni à leurs volumes.
  - `docker compose ps` contrôle l'état de santé (`healthy`) et les ports publiés des trois services.
  - `docker compose logs --no-color --tail=30 redis` confirme l'initialisation AOF et l'écoute TCP sans erreur ACL.
- **Résultat obtenu :**
  - `safetrip-redis` (`redis:7.4`, version `7.4.12`) a démarré sans erreur ACL (`Server initialized`, création de `appendonly.aof.1.base.rdb` et `appendonly.aof.1.incr.aof`, `Ready to accept connections tcp`) et est passé à l'état **`Up 3 minutes (healthy)`** sur `127.0.0.1:6379->6379/tcp` (le healthcheck `PING` authentifié via `REDIS_USER` et `REDIS_PASSWORD` a réussi).
  - `safetrip-postgres` (`postgres:16`) est resté **`Up 21 minutes (healthy)`** sur `127.0.0.1:5433->5432/tcp`.
  - `safetrip-mongo` (`mongo:7`, Replica Set `rs0`) est resté **`Up 21 minutes (healthy)`** sur `127.0.0.1:27018->27017/tcp`.
- **Preuve associée :**
  - Journaux texte capturés : [logs/02-docker-status-healthy.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/02-docker-status-healthy.txt) et [logs/02-redis-healthy-logs.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/02-redis-healthy-logs.txt).
  - Capture d'écran attendue (à capturer manuellement par l'utilisateur) : `screenshots/04-redis-health.png` *(les outils disponibles ne permettent pas de capturer automatiquement une vraie fenêtre de terminal ou Docker Desktop)*.
- **Conclusion :**
  - La boucle de redémarrage Redis est résolue sans perte de données ni suppression de volume.
  - Les trois moteurs (`PostgreSQL 16`, `MongoDB 7 rs0`, `Redis 7.4 ACL/AOF`) sont simultanément en ligne et sains (`healthy`) dans Docker Compose.

---

## Étape 3 — Vérification de PostgreSQL 16 (connectivité, base, rôles et privilèges)

- **Titre de l'étape :** Vérification en lecture seule de PostgreSQL 16 (`safetrip-postgres`).
- **Objectif :** Contrôler la connectivité réseau et locale vers PostgreSQL 16, vérifier l'existence de la base `safetrip`, lister les utilisateurs/rôles existants et auditer leurs privilèges sans rien modifier.
- **Commande exécutée :**
  ```powershell
  # Vérification TCP sur le port hôte publié (5433)
  node -e "const net=require('net'); const s=net.connect(5433,'127.0.0.1',()=>{console.log('TCP 127.0.0.1:5433 reachable from host'); s.end();});"

  # Vérification pg_isready et requêtes psql en lecture seule dans le conteneur
  @'
  SELECT current_database() AS database, current_user AS active_user, inet_server_addr() AS server_ip, inet_server_port() AS server_port, version();
  SELECT datname, pg_get_userbyid(datdba) AS owner, pg_encoding_to_char(encoding) AS encoding, datacl FROM pg_database WHERE NOT datistemplate ORDER BY datname;
  SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls FROM pg_roles ORDER BY rolname;
  SELECT r.rolname AS role, m.rolname AS member FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.roleid JOIN pg_roles m ON m.oid = am.member ORDER BY r.rolname, m.rolname;
  SELECT nspname, pg_get_userbyid(nspowner) AS owner, nspacl FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY nspname;
  SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
  '@ | docker compose exec -T postgres sh -c 'pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" && PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -P pager=off -v ON_ERROR_STOP=1'
  ```
- **Explication de la commande :**
  - Le test TCP vérifie que le port publié `127.0.0.1:5433` (évitant le conflit avec le service hôte sur `5432`) accepte les connexions depuis l'hôte.
  - `pg_isready` valide l'état d'acceptation des connexions sur `127.0.0.1:5432` dans le conteneur.
  - Les requêtes `psql` interrogent uniquement les vues système (`pg_database`, `pg_roles`, `pg_auth_members`, `pg_namespace`, `pg_tables`) sans exposer `pg_shadow` ni modifier aucun objet.
- **Résultat obtenu :**
  - Connectivité confirmée (`TCP 127.0.0.1:5433 reachable from host` et `127.0.0.1:5432 - accepting connections`), version `PostgreSQL 16.16`.
  - La base `safetrip` existe bien en encodage `UTF8` (avec `postgres`).
  - Rôles présents (`15` lignes) : les `14` rôles système `pg_*` et le super-utilisateur d'initialisation (`replace_with_pg_init_admin_user`, `rolsuper = t`). Les rôles applicatifs SafeTrip (`safetrip_owner`, `safetrip_app`, `safetrip_readonly`, `safetrip_repl`) n'existent pas encore à ce stade (`P0-03`).
  - Schéma `public` détenu par `pg_database_owner` avec ACL `{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner}` (`PUBLIC` limité à `USAGE`, sans droit `CREATE`) et `0` table applicative créée (`(0 rows)`).
- **Preuve associée :**
  - Journal texte capturé : [logs/03-postgresql-verification.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/03-postgresql-verification.txt).
  - Capture d'écran attendue (à capturer manuellement par l'utilisateur) : `screenshots/02-postgresql-health.png` *(les outils disponibles ne permettent pas de capturer automatiquement une vraie fenêtre de terminal)*.
- **Conclusion :**
  - PostgreSQL 16 est joignable et prêt sur `127.0.0.1:5433`, la base `safetrip` existe et aucune table n'a encore été créée.
  - **Points d'attention notés :** (1) le `.env` local utilisé au démarrage contient encore le nom d'utilisateur placeholder `replace_with_pg_init_admin_user` pour `POSTGRES_USER` (à personnaliser avant la suite si nécessaire) ; (2) les rôles à moindre privilège (`safetrip_owner`, `safetrip_app`, `safetrip_readonly`, `safetrip_repl`) devront être créés et testés lors des étapes `P0-04` / `P0-06` / `M7`.

---

## Étape 4 — Audit `.env` et vérification de MongoDB 7 (Replica Set `rs0`)

- **Titre de l'étape :** Contrôle de configuration `.env` (sans exposer les secrets) et vérification en lecture seule de MongoDB 7 (`safetrip-mongo`).
- **Objectif :** Vérifier la présence des placeholders dans `.env`, contrôler la connectivité vers MongoDB (`127.0.0.1:27018`), confirmer l'état `PRIMARY` du Replica Set `rs0` et lister les utilisateurs/collections existants.
- **Commande exécutée :**
  ```powershell
  # Test TCP hôte vers MongoDB (27018)
  node -e "const net=require('net'); const s=net.connect(27018,'127.0.0.1',()=>{console.log('TCP 127.0.0.1:27018 reachable from host'); s.end();});"

  # Vérification mongosh dans le conteneur (admin auth, ping, rs.status, users, collections)
  docker compose exec -T mongo sh
  ```
- **Explication de la commande :**
  - Le contrôle `.env` a vérifié les noms de variables et l'état placeholder sans afficher aucun mot de passe.
  - Les requêtes `mongosh` vérifient `ping`, `hello().isWritablePrimary`, `rs.status()`, les bases existantes, les utilisateurs de `admin`/`safetrip` et les collections de `safetrip`.
- **Résultat obtenu :**
  - **Audit `.env` :** `POSTGRES_USER` vaut toujours `replace_with_pg_init_admin_user`, et les mots de passe `.env` utilisent encore les valeurs placeholder `replace_with_*` (aucun secret exposé). `PGPORT=5433`, `PG_HOST_PORT=5433`, `MONGO_HOST_PORT=27018`, `REDIS_HOST_PORT=6379` sont configurés.
  - **MongoDB :** Connectivité confirmée (`TCP 127.0.0.1:27018 reachable from host`), `ping: { ok: 1 }`, `isWritablePrimary: true`, `setName: 'rs0'`, membre `mongo:27017` en état `PRIMARY` (`health: 1`).
  - Seul `mongoAdmin` (`root` sur `admin`) existe ; `safetripUsers: []` et `safetripCollections: []` (rôles applicatifs et collections à créer).
- **Preuve associée :**
  - Journal texte capturé : [logs/04-mongodb-verification.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/04-mongodb-verification.txt).
  - Capture d'écran attendue (à capturer manuellement par l'utilisateur) : `screenshots/03-mongodb-health.png`.
- **Conclusion :**
  - Le Replica Set mono-nœud `rs0` est sain et prêt pour la création des rôles (`000_roles.js`) et des collections/index (`100_inas.js`, `200_aya.js`, `300_malak.js`).

---

## Étape 5 — Vérification de Redis 7.4 et contrôle des ACL

- **Titre de l'étape :** Vérification fonctionnelle des comptes ACL Redis 7.4 (`safetrip-redis`).
- **Objectif :** Confirmer la connectivité sur `127.0.0.1:6379`, vérifier le refus des connexions anonymes et des commandes dangereuses/hors périmètre, et valider les lectures/écritures autorisées sur `sess:*`.
- **Commande exécutée :**
  ```powershell
  # Test TCP hôte vers Redis (6379)
  node -e "const net=require('net'); const s=net.connect(6379,'127.0.0.1',()=>{console.log('TCP 127.0.0.1:6379 reachable from host'); s.end();});"

  # Vérification ACL dans le conteneur (default off, safetrip_app, monitor, repl)
  docker compose exec -T redis sh
  ```
- **Explication de la commande :**
  - Teste l'authentification `safetrip_app` (`PING`), le rejet anonyme (`NOAUTH`), le rejet des commandes `FLUSHALL`, `CONFIG GET`, `KEYS *`, `ACL WHOAMI` et des clés hors préfixe (`other:probe`), les opérations autorisées (`SET`/`GET`/`TTL`/`DEL` sur `sess:probe-verify`), ainsi que les rôles `monitor` et `repl`.
- **Résultat obtenu :**
  - `TCP 127.0.0.1:6379 reachable from host`.
  - Connexion anonyme refusée : `NOAUTH Authentication required.`
  - `safetrip_app` : `PING` → `PONG` ; `SET`/`GET`/`TTL`/`DEL` sur `sess:probe-verify` → succès ; `FLUSHALL`, `CONFIG GET`, `KEYS *`, `ACL WHOAMI` et clé `other:probe` → refusés (`NOPERM`).
  - `monitor` : `PING`, `ROLE` (`master`), `INFO server` (`7.4.12`) → succès ; `SET` → refusé (`NOPERM`).
  - `repl` : `PING` → `PONG` ; `GET` → refusé (`NOPERM`).
- **Preuve associée :**
  - Journal texte capturé : [logs/05-redis-verification.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/05-redis-verification.txt).
  - Capture d'écran attendue (à capturer manuellement par l'utilisateur) : `screenshots/04-redis-health.png`.
- **Conclusion :**
  - Les ACL Redis 7.4 respectent strictement le principe du moindre privilège dès `P0-03`.

---

## Étape 6 — Création et validation des schémas, rôles et privilèges (PostgreSQL & MongoDB)

- **Titre de l'étape :** Déploiement des schémas SQL/NoSQL, création des rôles à moindre privilège et tests de contraintes (`P0-04` / `P0-06`).
- **Objectif :** Créer les 9 tables PostgreSQL, les 3 collections MongoDB avec validateurs et index, créer les rôles applicatifs (`safetrip_owner`, `safetrip_app`, `safetrip_readonly`, `safetrip_repl`, `safetrip_reader`), et valider les refus de privilèges et contraintes d'intégrité.
- **Commande exécutée :**
  ```powershell
  # Exécution idempotente des scripts SQL PostgreSQL (000_core -> 300_malak, 900_roles, 910/920/930_grants)
  # et des scripts JS MongoDB (000_roles -> 300_malak) via docker compose exec -T, puis tests SQL/mongosh.
  ```
- **Explication de la commande :**
  - Côté PostgreSQL : création des tables `users`, `trips`, `trip_members`, `contacts`, `invitations`, `expenses`, `expense_shares`, `payments`, `finance_outbox`, attribution de la propriété à `safetrip_owner`, et octroi de privilèges ciblés à `safetrip_app` et `safetrip_readonly`.
  - Côté MongoDB : création des comptes `safetrip_app` (`readWrite` sur `safetrip`) et `safetrip_reader` (`read` sur `safetrip`), puis des collections `trip_details`, `itineraries` et `finance_journal` avec schémas JSON Schema et index uniques/secondaires.
  - Les tests de contraintes PostgreSQL ont été exécutés dans une transaction suivie d'un `ROLLBACK` complet (`tables_clean_users=0`), et les documents de test MongoDB ont été supprimés juste après vérification.
- **Résultat obtenu :**
  - PostgreSQL : les 9 tables existent et appartiennent à `safetrip_owner` ; `safetrip_app` ne peut ni créer/supprimer de tables ni exécuter `DELETE` sur `trips`, `expenses` ou `payments` ; `safetrip_readonly` est limité à `SELECT` ; `safetrip_repl` n'a pas `CONNECT` sur `safetrip` ; toutes les contraintes (`23505`, `23514`) rejettent les données invalides.
  - MongoDB : les 3 collections et 4 index métier sont créés ; `safetrip_app` échoue sur `dropDatabase` et `createUser` (`Unauthorized`), l'unicité `tripId` (`11000`) et le validateur (`121`) rejettent les documents invalides ; `safetrip_reader` est limité à la lecture (`Unauthorized` en écriture).
- **Preuve associée :**
  - Journal texte capturé : [logs/06-roles-and-schemas-verification.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/06-roles-and-schemas-verification.txt).
  - Captures d'écran attendues (à capturer manuellement si nécessaire pour la soutenance) : `screenshots/05-postgres-schemas-roles.png`, `screenshots/06-mongo-collections-roles.png`.
- **Conclusion :**
  - Les trois moteurs de SafeTrip disposent désormais de leurs structures de données, rôles à moindre privilège et contrôles d'intégrité validés sans aucune perte de données ni suppression de volume.

---

## Étape 7 — Résolution des identifiants `.env`, création de `safetrip_admin` et synchronisation des 3 SGBD

- **Titre de l'étape :** Remplacement sécurisé des placeholders `.env`, bascule vers `safetrip_admin` et vérification d'authentification multi-bases.
- **Objectif :** Remplacer les identifiants placeholder du `.env` local sans exposer de secrets ni supprimer les volumes Docker, créer un compte d'administration PostgreSQL propre (`safetrip_admin`), désactiver le rôle placeholder initial et vérifier la connexion applicative sur PostgreSQL, MongoDB et Redis.
- **Commande exécutée :**
  ```powershell
  # Génération locale de mots de passe aléatoires, synchronisation PostgreSQL/MongoDB/Redis,
  # recréation ciblée de postgres et redis (sans -v), verrouillage NOLOGIN de l'ancien rôle et tests de connexion.
  docker compose up -d --wait postgres redis
  docker compose ps
  ```
- **Explication de la commande :**
  - Des mots de passe aléatoires générés via `crypto.randomBytes` ont remplacé les valeurs placeholder dans `.env` (sans jamais être affichés).
  - Le rôle `safetrip_admin` a reçu la propriété des bases `safetrip` et `postgres`, puis les mots de passe des rôles applicatifs (`safetrip_owner`, `safetrip_app`, `safetrip_readonly`, `safetrip_repl`, `mongoAdmin`, `safetrip_reader`, Redis ACL) ont été mis à jour.
  - Après vérification complète des connexions, le compte bootstrap `replace_with_pg_init_admin_user` a été verrouillé (`NOLOGIN`) tout en préservant l'intégrité des catalogues système PostgreSQL et des volumes Docker.
- **Résultat obtenu :**
  - `Remaining placeholder keys in .env: NONE`.
  - `safetrip_admin` actif (`canlogin=true, super=true`) et `replace_with_pg_init_admin_user` désactivé (`canlogin=false`).
  - Authentification confirmée pour `safetrip_app` sur PostgreSQL (`safetrip_app:0`), MongoDB (`admin` & `safetrip_app`) et Redis (`PONG`), avec les trois conteneurs `healthy`.
- **Preuve associée :**
  - Journal texte capturé : [logs/07-credentials-and-auth-sync.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/07-credentials-and-auth-sync.txt).
- **Conclusion :**
  - Les trois bases utilisent désormais des identifiants locaux uniques et cohérents, prêts pour la connexion du backend Express.

---

## Étape 8 — Implémentation du backend, intégration frontend et tests multi-bases

- **Titre de l'étape :** Implémentation complète du backend Express, des 5 modules métier, du frontend Bootstrap 5 et des tests d'intégration sur PostgreSQL, MongoDB et Redis.
- **Objectif :** Installer les dépendances backend, intégrer les trois pilotes (`pg`, `mongodb`, `ioredis`), exposer `/api/health` et les endpoints des modules M1 à M6, relier les pages HTML/Bootstrap 5 et valider l'ensemble par des tests d'intégration réels.
- **Commande exécutée :**
  ```powershell
  Push-Location backend; npm.cmd test; Pop-Location
  node scripts/create-fixture.js
  node scripts/replay-outbox.js
  ```
- **Explication de la commande :**
  - `npm.cmd test` exécute `node --test` sur les 4 suites (`core`, `inas`, `aya`, `malak`) contre les conteneurs Docker réels (`PostgreSQL 16`, `MongoDB 7 rs0`, `Redis 7.4 ACL`).
  - `create-fixture.js` crée 3 utilisateurs réels, un voyage et 3 sessions Redis ; `replay-outbox.js` vérifie la synchronisation `finance_outbox` → `finance_journal`.
- **Résultat obtenu :**
  - `4 suites`, `10 tests`, `10 pass`, `0 fail` (`4588.7 ms`) : santé `/api/health` (`200`), pages statiques frontend, garde `401`/`400`/`403`/`404`, inscription/connexion/limitation `429`/profil/déconnexion, CRUD voyages + `trip_details` + invalidation `cache:trip:*`, contacts/invitations Redis TTL/retrait `LEFT`, itinéraires imbriqués + verrouillage optimiste `409` + permissions notes, dépenses + arrondi en centimes + somme des soldes nulle + idempotence `Idempotency-Key` + concurrence `pg_advisory_xact_lock` + outbox replay MongoDB.
  - `create-fixture.js` et `replay-outbox.js` exécutés avec succès (`code 0`).
- **Preuve associée :**
  - Journal texte capturé : [logs/08-backend-integration-tests.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/08-backend-integration-tests.txt).
- **Conclusion :**
  - L'application backend et son interface frontend Bootstrap 5 sont opérationnelles de bout en bout sur les trois SGBD. Prochaine étape : configuration HA/réplication (Module 7), collection Postman et preuves visuelles pour la soutenance (Module 8).


---

## Étape 9 — Validation élargie des modules M1–M4 (Inas & Aya) et sonde HTTP Frontend

- **Titre de l'étape :** Couverture étendue des tests d'intégration Inas (M1/M2) et Aya (M3/M4), audit DOM/API et sonde HTTP des pages statiques.
- **Objectif :** Valider les correctifs apportés aux lots Inas et Aya (nettoyage Redis en rollback d'invitation, tri chronologique des étapes/activités, édition complète côté interface `itinerary.html`, mode contacts autonome sur `members.html`, verrouillage UI pour les simples `MEMBER`), ainsi que le service effectif des pages HTML/CSS/JS par Express.
- **Commande exécutée :**
  ```powershell
  npm.cmd test --prefix backend
  node backend/src/server.js # puis sonde HTTP GET /api/health et 21 ressources HTML/CSS/JS M1-M4
  ```
- **Explication de la commande :**
  - `npm.cmd test --prefix backend` exécute les 12 tests répartis sur les 4 suites (`core`, `inas`, `aya`, `malak`) contre les conteneurs PostgreSQL 16, MongoDB 7 `rs0` et Redis 7.4 ACL, sans modifier les tests ni la logique métier de Malak.
  - La sonde HTTP vérifie en conditions réelles la réponse `200 OK` sur `/api/health` ainsi que sur les 9 pages HTML M1–M4, `styles.css` et les 11 scripts JavaScript (`common`, `inas`, `aya`).
- **Résultat obtenu :**
  - `4 suites`, `12 tests`, `12 pass`, `0 fail`, `0 skipped` (`8603.5 ms`).
  - `/api/health` retourne HTTP `200` (`postgres: up`, `mongo: up`, `redis: up`) et les 21 ressources frontend M1–M4 retournent HTTP `200` avec encodage UTF-8 correct.
  - Vérification navigateur interactive Chrome DevTools (`browser`) bloquée car Google Chrome n'avait pas le débogage distant actif (`DevToolsActivePort` absent sur le poste ; à capturer après activation de `chrome://inspect/#remote-debugging`).
- **Preuve associée :**
  - Journal des 12 tests d'intégration : [logs/09-backend-integration-tests-m1-m4.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/09-backend-integration-tests-m1-m4.txt).
  - Journal sonde HTTP santé & ressources frontend : [logs/10-live-http-assets-and-health.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/10-live-http-assets-and-health.txt).
- **Conclusion :**
  - Les parcours API, contrôles d'accès, validations, caches et fichiers statiques des modules M1 à M4 d'Inas et d'Aya sont validés sans régression sur le noyau ni sur le lot Malak.

---

## Étape 10 — Livrables partagés et lots HA / Documentation M7–M8 (Inas & Aya)

- **Titre de l'étape :** Livraison du Dockerfile backend, des topologies HA PostgreSQL (Inas) et MongoDB (Aya), de la collection Postman et des documentations techniques séparées.
- **Objectif :** Compléter les livrables Module 7 et Module 8 pour l'infrastructure commune et les lots Inas et Aya tout en préservant intégralement le lot M5/M6 et Redis HA Sentinel de Malak.
- **Commande exécutée :**
  ```powershell
  sh -n scripts/pg-ha-primary-init.sh
  sh -n scripts/mongo-ha-entrypoint.sh
  docker compose --env-file .env.example config -q
  docker compose --env-file .env.example --profile app config -q
  docker compose --env-file .env.example -f docker/ha/compose.postgres.yml config -q
  docker compose --env-file .env.example -f docker/ha/compose.mongo.yml config -q
  ```
- **Explication de la commande :**
  - Vérifie la syntaxe POSIX des scripts d'initialisation HA (fins de ligne LF), la validité de tous les fichiers Compose avec variables `.env.example`, la validité JSON de [SafeTrip.postman_collection.json](file:///c:/Users/ayaso/Desktop/SafeTrip/postman/SafeTrip.postman_collection.json), ainsi que l'encodage UTF-8 et la syntaxe JS.
- **Résultat obtenu :**
  - Toutes les validations syntaxiques et structurelles (`sh -n`, `docker compose config -q`, JSON Postman, `node --check`, UTF-8 sans BOM, `.env` ignoré par Git) ont réussi.
  - Limites environnementales constatées lors de l'étape : `docker build -f backend/Dockerfile .` a échoué faute d'accès DNS/internet vers Docker Hub (`node:22-bookworm-slim` non présent localement), et le démarrage en direct des topologies HA (`compose.postgres.yml` et `compose.mongo.yml`) n'a pas pu aboutir car le daemon Docker Desktop (`dockerDesktopLinuxEngine`) s'est arrêté en fin de session.
- **Preuve associée :**
  - Journal de vérification des livrables : [logs/11-deliverables-syntax-and-compose-check.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/11-deliverables-syntax-and-compose-check.txt).
  - Documentations techniques séparées : [inas-m1-m2.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/api/inas-m1-m2.md) et [aya-m3-m4.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/api/aya-m3-m4.md).
  - Captures à réaliser manuellement après démarrage Docker Desktop & Chrome remote debugging : `screenshots/07-pg-ha-replication.png`, `screenshots/08-mongo-rs-status.png`, `screenshots/09-postman-collection.png`, `screenshots/10-frontend-m1-m4-chrome.png`.
- **Conclusion :**
  - Les livrables techniques d'Inas et d'Aya (code, tests, Dockerfile, topologies HA PG/Mongo, collection Postman et documentations séparées) sont complets, cohérents et prêts pour l'exécution de démonstration HA dès que Docker Desktop et Internet/Chrome remote debugging seront disponibles.


---

## Étape 11 — Build et vérification de l'image Docker backend (`Dockerfile`)

- **Titre de l'étape :** Construction et contrôle de l'image `safetrip-backend` (`Node.js 22`, utilisateur non-root `node`).
- **Objectif :** Valider la construction de l'image applicative backend + frontend statique et vérifier l'environnement d'exécution interne sans vulnérabilité ni droit root.
- **Commande exécutée :**
  ```powershell
  docker build -f backend/Dockerfile -t safetrip-backend:verify .
  docker run --rm safetrip-backend:verify sh -c "id; node -v; node --check src/server.js; node --check src/app.js; ls -d ../frontend"
  ```
- **Explication de la commande :**
  - Construit l'image à partir de `node:22-bookworm-slim`, installe les dépendances de production (`npm ci --omit=dev` ou `npm install --omit=dev`), copie `backend/src` et `frontend`, puis bascule sous `USER node` (`uid=1000`).
- **Résultat obtenu :**
  - Image construite avec succès (`safetrip-backend:verify`, `360MB`, `108 packages`, `0 vulnerabilities`), `uid=1000(node)`, Node `v22.24.0`, contrôle syntaxique et présence de `../frontend` confirmés.
- **Preuve associée :**
  - Journal complet de build et inspection : [logs/12-backend-docker-build-and-inspect.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/12-backend-docker-build-and-inspect.txt).
- **Conclusion :**
  - L'image applicative SafeTrip est opérationnelle et prête pour une exécution conteneurisée dans `safetrip-net`.

---

## Étape 12 — Validation HA PostgreSQL 16 (Lot Inas `IN-08`) : réplication streaming et promotion manuelle

- **Titre de l'étape :** Test isolé de la topologie PostgreSQL primaire / secondaire et simulation de panne avec `pg_promote()`.
- **Objectif :** Démontrer la réplication streaming entre `safetrip-pg-primary` et `safetrip-pg-replica`, la protection lecture seule sur standby, la survie en lecture après arrêt du primaire et la promotion manuelle conforme à la section 20 du cahier des charges.
- **Commande exécutée :**
  ```powershell
  docker compose --env-file .env -f docker/ha/compose.postgres.yml up -d --wait
  # Tests pg_stat_replication, pg_is_in_recovery(), INSERT safetrip_app, stop pg-primary, SELECT pg_promote(true, 30), puis stop HA
  ```
- **Explication de la commande :**
  - Les conteneurs dev ont d'abord été mis en pause proprement (`docker compose stop`, volumes conservés) pour préserver la mémoire Docker (`2,78 GiB`).
  - L'initialisation `99-ha-repl.sh` sur le primaire et `pg_basebackup -R` sur le réplica ont été testés en conditions réelles, puis les deux conteneurs HA ont été arrêtés proprement (`stop`) en conservant `ha_pgdata_ha_primary` et `ha_pgdata_ha_replica`.
- **Résultat obtenu :**
  - Mémoire utilisée : `~39 MiB` au total (`20,15 MiB` + `19,08 MiB`).
  - `pg_stat_replication` : réplication `streaming` (`safetrip_repl`, LSN `0/30543A8` synchronisé).
  - Écriture sous `SET ROLE safetrip_app` sur le primaire visible sur le réplica (`pg_is_in_recovery = t`), tandis que l'écriture directe sur standby échoue (`cannot execute INSERT in a read-only transaction`).
  - Après arrêt de `safetrip-pg-primary`, lecture préservée sur `safetrip-pg-replica`, promotion manuelle (`pg_promote = t`, `pg_is_in_recovery = f`) et nouvelle écriture `safetrip_app` réussie (`2` lignes au total).
- **Preuve associée :**
  - Journal complet PostgreSQL HA : [logs/13-postgres-ha-replication-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/13-postgres-ha-replication-and-failover.txt).
  - Capture manuelle à prévoir : `screenshots/07-pg-ha-replication.png`.
- **Conclusion :**
  - Le lot HA PostgreSQL d'Inas (`IN-08`) est entièrement validé en conditions réelles sans impact sur les volumes de développement.

---

## Étape 13 — Validation HA MongoDB 7 Replica Set `rs0` à 3 nœuds (Lot Aya `AY-09`)

- **Titre de l'étape :** Test isolé du Replica Set MongoDB `rs0` à 3 membres, réplication, élection automatique et resynchronisation.
- **Objectif :** Prouver la réplication multi-nœuds avec keyfile partagé, l'application des privilèges `safetrip_app` / `safetrip_reader`, le basculement automatique lors de l'arrêt du primaire et le rattrapage de l'ancien primaire à son retour.
- **Commande exécutée :**
  ```powershell
  docker compose --env-file .env -f docker/ha/compose.mongo.yml up -d --wait
  # Tests rs.status(), insertOne safetrip_app (w: 'majority'), refus safetrip_reader, lecture secondaire, stop mongo-1, élection, update post-failover, start mongo-1, puis stop HA
  ```
- **Explication de la commande :**
  - Exécution isolée avec `--wiredTigerCacheSizeGB 0.25` par nœud pour rester dans le budget mémoire WSL2 de `2,78 GiB`.
  - Tous les conteneurs HA ont ensuite été arrêtés (`stop`) avec conservation intégrale des 7 volumes `ha_mongo*`.
- **Résultat obtenu :**
  - Empreinte mémoire combinée des 3 nœuds : `~534 MiB` (`196,5 + 250,7 + 86,52 MiB`) sur `2,779 GiB`.
  - `rs.status()` initial : `mongo-1` (`PRIMARY`), `mongo-2` (`SECONDARY`), `mongo-3` (`SECONDARY`).
  - Insertion `safetrip_app` (`w: 'majority'`) acquittée et lue sur le secondaire `mongo-2`; écriture refusée pour `safetrip_reader` (`Unauthorized`).
  - Après `stop mongo-1` : **élection automatique de `mongo-2:27017` en `PRIMARY`**, mise à jour (`version: 2`) validée avec `writeConcern: { w: 2 }`, puis resynchronisation automatique de `mongo-1` (`version: 2` reçue en `SECONDARY`).
- **Preuve associée :**
  - Journal complet MongoDB HA : [logs/14-mongodb-ha-replicaset-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/14-mongodb-ha-replicaset-and-failover.txt).
  - Capture manuelle à prévoir : `screenshots/08-mongo-rs-status.png`.
- **Conclusion :**
  - Le lot HA MongoDB d'Aya (`AY-09`) est validé de bout en bout (réplication, rôles, failover automatique et reprise).

---

## Étape 14 — Restauration MVP, backend conteneurisé, tests d'intégration `12/12` et collection Postman (`39/39`)

- **Titre de l'étape :** Restauration de l'environnement SafeTrip, vérification du backend conteneurisé et exécution complète des scénarios Postman.
- **Objectif :** Rétablir les trois SGBD de développement en état `healthy` (en corrigeant la désynchronisation d'environnement de `safetrip-mongo` sans perte de volume), valider l'application conteneurisée (`--profile app`), rejouer les tests d'intégration et exécuter les 5 dossiers Postman M1–M4.
- **Commande exécutée :**
  ```powershell
  docker compose --env-file .env up -d --wait
  npm.cmd test --prefix backend
  docker compose --env-file .env --profile app up -d --wait backend
  # Sonde /api/health & exécution des 39 requêtes de postman/SafeTrip.postman_collection.json
  ```
- **Explication de la commande :**
  - `docker compose --env-file .env up -d --wait` a recréé le conteneur `safetrip-mongo` avec les identifiants `.env` synchronisés tout en préservant les volumes persistants `safetrip_pgdata`, `safetrip_mongodata`, `safetrip_mongoconfig` et `safetrip_redisdata`.
  - Le scénario complet `postman/SafeTrip.postman_collection.json` a ensuite été exécuté contre le backend conteneurisé sur `http://127.0.0.1:3000` (sans toucher aux modules M5/M6 ni Redis Sentinel de Malak).
- **Résultat obtenu :**
  - Les 4 services (`safetrip-backend`, `safetrip-postgres`, `safetrip-mongo`, `safetrip-redis`) sont `healthy` avec une consommation totale d'environ `~307 MiB / 2,779 GiB`.
  - `npm.cmd test --prefix backend` : **`4 suites`, `12 tests`, `12 pass`, `0 fail`**.
  - Sonde HTTP conteneurisée : `GET /api/health` → `200`, `GET /index.html` → `200`.
  - Exécution Postman : **`39/39` requêtes réussies** sur les 5 dossiers (`Core`, `Inas M1`, `Inas M2`, `Aya M3`, `Aya M4`).
  - Tests navigateur Chrome DevTools (`browser`) : toujours bloqués car Google Chrome n'avait pas le débogage distant activé (`DevToolsActivePort` absent).
- **Preuve associée :**
  - Restauration MVP & santé conteneurisée : [logs/15-mvp-restored-and-container-check.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/15-mvp-restored-and-container-check.txt).
  - Exécution complète Postman : [logs/16-postman-collection-execution.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/16-postman-collection-execution.txt).
- **Conclusion :**
  - L'environnement MVP complet (4 conteneurs sains, tests d'intégration `12/12`, collection Postman `39/39`) et les deux lots HA PostgreSQL/MongoDB d'Inas et d'Aya sont vérifiés ; seule la visite interactive dans Chrome reste à lancer après activation de `chrome://inspect/#remote-debugging`.


---

## Étape 15 — Nettoyage M1–M4 (retrait des fichiers locaux M5/M6) et validation de démarrage vierge

- **Titre de l'étape :** Retrait des 16 fichiers M5/M6 générés localement et validation complète du socle partagé + Inas (M1/M2) + Aya (M3/M4).
- **Objectif :** Isoler une base propre et fonctionnelle contenant exclusivement l'infrastructure partagée Phase 0 et les lots d'Inas et d'Aya afin de ne pas entrer en conflit avec le travail réel de Malak.
- **Commande exécutée :**
  ```powershell
  npm.cmd test --prefix backend
  docker compose --env-file .env --profile app up -d --build --wait backend
  # Sonde /api/health, 9 pages M1-M4 (200), ressources finance retirées (404), Postman (39/39),
  # et initialisation vierge éphémère PostgreSQL 16 (sans 300_malak.sql) & MongoDB 7 (sans 300_malak.js)
  ```
- **Explication de la commande :**
  - Suppression ciblée des 16 fichiers M5/M6 créés localement (`backend/src/modules/finance/`, `backend/tests/malak/`, `300_malak.sql`, `930_grants.sql`, `300_malak.js`, `expenses.html`, `payments.html`, `frontend/js/malak/`, `scripts/replay-outbox.js`).
  - Adaptation des points partagés : [app.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/src/app.js), [900_roles.sql](file:///c:/Users/ayaso/Desktop/SafeTrip/database/postgres/900_roles.sql), [core.test.js](file:///c:/Users/ayaso/Desktop/SafeTrip/backend/tests/core/core.test.js) et [navbar.js](file:///c:/Users/ayaso/Desktop/SafeTrip/frontend/js/common/navbar.js).
- **Résultat obtenu :**
  - Références résiduelles vers les fichiers finance supprimés : `0`.
  - Tests d'intégration : **`3 suites` (`aya`, `core`, `inas`), `11/11 pass`, `0 fail`, `0 skipped`**.
  - Conteneur `safetrip-backend` reconstruit sans Malak : `healthy` (`GET /api/health` → `200`, 9 pages M1–M4 → `200`, actifs finance retirés → `404`), exécution Postman **`39/39` requêtes**.
  - Initialisation vierge PostgreSQL 16 sans `300_malak.sql` : les `5` tables (`users`, `trips`, `trip_members`, `contacts`, `invitations`) sont créées et attribuées à `safetrip_owner` sans aucune erreur.
  - Initialisation vierge MongoDB 7 sans `300_malak.js` : collections `['itineraries', 'trip_details']` créées et accessibles via `safetrip_app`.
- **Preuve associée :**
  - Journal de vérification propre M1–M4 : [logs/17-clean-m1-m4-verification.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/17-clean-m1-m4-verification.txt).
- **Conclusion :**
  - La base de code est propre, autonome et prête à être partagée pour Inas et Aya tout en permettant à Malak d'intégrer ses propres modules M5/M6 ultérieurement sans conflit.


---

## Étape 16 — Validation HA Redis 7.4 avec Sentinel (Lot Malak `MA-08`)

- **Titre de l'étape :** Topologie Redis 7.4 Haute Disponibilité (1 Master + 1 Replica + 3 Sentinels, quorum = 2), ACL strictes, connexion backend via Sentinel et failover réel.
- **Objectif :** Démontrer la réplication Redis Master/Replica avec authentification séparée (`safetrip_app`, `repl`, `monitor`, `sentinel_ctrl`, `requirepass` Sentinel), connecter le vrai backend SafeTrip via `REDIS_SENTINELS`, provoquer l’arrêt du Master et vérifier la promotion automatique du Replica ainsi que la continuité des requêtes sans redémarrer le backend.
- **Commandes exécutées :**
  ```powershell
  docker compose --env-file .env -f docker/ha/compose.redis.yml up -d --wait
  # Tests ACL négatifs/positifs, INFO replication, SENTINEL masters
  # Connexion d'un conteneur backend sur ha_safetrip-redis-ha-net avec REDIS_SENTINELS=redis-sentinel-1:26379,redis-sentinel-2:26379,redis-sentinel-3:26379
  docker compose --env-file .env -f docker/ha/compose.redis.yml stop redis-master
  # Vérification promotion Replica (role:master), continuité HTTP (/api/health, /api/users/me, PUT/GET/DELETE /api/trips, logout)
  docker compose --env-file .env -f docker/ha/compose.redis.yml start redis-master
  # Vérification réintégration automatique en replica (role:slave, master_link_status:up) puis redémarrage propre
  ```
- **Explication des commandes :**
  - [docker/ha/compose.redis.yml](file:///c:/Users/ayaso/Desktop/SafeTrip/docker/ha/compose.redis.yml) déploie isolément `safetrip-redis-master` (`172.25.0.10`), `safetrip-redis-replica` (`172.25.0.11`) et `safetrip-redis-sentinel-{1,2,3}` (`172.25.0.21..23`, quorum `2`) sans modifier les stacks PostgreSQL HA / MongoDB HA ni les volumes de développement.
  - [scripts/redis-ha-entrypoint.sh](file:///c:/Users/ayaso/Desktop/SafeTrip/scripts/redis-ha-entrypoint.sh), [database/redis/sentinel.conf.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/sentinel.conf.template) et [database/redis/users.acl.template](file:///c:/Users/ayaso/Desktop/SafeTrip/database/redis/users.acl.template) appliquent les ACL : `default off`, `safetrip_app` limité aux préfixes applicatifs (`sess:*`, `rl:*`, `inv:*`, `cache:*`, `idem:*`, commande `+role` ajoutée pour `ioredis` Sentinel, `FLUSHALL`/`FLUSHDB`/`CONFIG`/`KEYS` refusés) et `sentinel_ctrl` limité au canal `__sentinel__:hello` sans accès aux clés.
  - L’adressage IP fixe sur le sous-réseau `172.25.0.0/24` évite le blocage DNS (`Failed to resolve hostname` / `+tilt`) lorsqu’un conteneur Master est arrêté via `docker compose stop`.
- **Résultat obtenu :**
  - Consommation mémoire totale des 5 conteneurs Redis HA : `~23,4 MiB / 2,779 GiB` (compatible avec la contrainte Docker WSL2).
  - Réplication initiale confirmée (`connected_slaves:1`, `master_link_status:up`, `lag=0`), refus ACL confirmés (`NOAUTH`, `NOPERM`, `READONLY`), réplication de `cache:trip:<tripId>` confirmée sur Master et Replica.
  - Après `stop redis-master` : quorum `3/2`, promotion automatique de `safetrip-redis-replica` (`172.25.0.11`) en **Master** en **`5,03 s`** (`+switch-master`).
  - Continuité applicative du backend vérifiée sans redémarrage : `/api/health` (`200`, `redis: "up"`), `/api/users/me` (`200` avec la même session `sid`), `PUT`/`GET`/`DELETE /api/trips/:id` (`200`/`200`/`204`), `POST /api/auth/logout` (`204` suivi de `401`).
  - Après `start redis-master` : réintégration automatique en `role:slave` (`master_host:172.25.0.11`, `master_link_status:up`) en `12 s`, puis redémarrage propre de la pile confirmant tous les nœuds `healthy` et `17/17` tests backend `PASS`.
- **Preuve associée :**
  - Journal complet (sans aucun secret exposé) : [logs/18-redis-ha-sentinel-and-failover.txt](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/preuves/logs/18-redis-ha-sentinel-and-failover.txt).
  - Captures d'écran à réaliser manuellement par l'utilisateur : `screenshots/09-redis-ha-replication.png`, `screenshots/10-redis-sentinel-failover.png`, `screenshots/11-redis-backend-sentinel-continuity.png`.
- **Conclusion :**
  - L'exigence **MA-08** (Redis Master, Replica, 3 Sentinels quorum 2, ACL strictes, connexion réelle du backend via Sentinel et bascule automatique sans perte de session) est implémentée et prouvée en conditions réelles.

---

## Inventaire des preuves et Checklist des captures d'écran manquantes

> **Règle d'authenticité :** Aucune capture artificielle n'est générée dans ce dossier. Seul le fichier `screenshots/02-docker-all-healthy.png.png` (capturé manuellement par l'utilisateur ; double suffixe `.png.png` à noter) est actuellement présent dans `docs/preuves/screenshots/`.

### Preuves textuelles archivées (`docs/preuves/logs/`)

- `01-docker-status.txt` & `01-redis-restart-logs.txt` : diagnostic initial Docker et boucle ACL Redis
- `02-docker-status-healthy.txt` & `02-redis-healthy-logs.txt` : correction ACL Redis et santé des 3 moteurs
- `03-postgresql-verification.txt`, `04-mongodb-verification.txt`, `05-redis-verification.txt` : vérifications unitaires des 3 moteurs et ACL Redis
- `06-roles-and-schemas-verification.txt` & `07-credentials-and-auth-sync.txt` : schémas, rôles moindre privilège, refus d'écriture/DDL et authentification applicative
- `08` à `12` : tests d'intégration initiaux, sonde HTTP frontend, validation Compose/scripts, build `Dockerfile`
- `13-postgres-ha-replication-and-failover.txt` : réplication streaming PostgreSQL 16 + `pg_promote()` (`IN-08`)
- `14-mongodb-ha-replicaset-and-failover.txt` : Replica Set MongoDB 7 `rs0` 3 nœuds + élection auto + resync (`AY-09`)
- `15-mvp-restored-and-container-check.txt`, `16-postman-collection-execution.txt`, `17-clean-m1-m4-verification.txt` : exécution Postman M1–M4 (`39/39`) et socle propre
- `18-redis-ha-sentinel-and-failover.txt` : réplication Redis HA + 3 Sentinels (`quorum 2`), ACL, continuité backend via `REDIS_SENTINELS` et promotion automatique en `5,03 s` (`MA-08`)

### Checklist des captures d'écran réelles à réaliser manuellement (`docs/preuves/screenshots/`)

| Fichier cible | Statut actuel | Ce qui doit apparaître sur la capture réelle |
| :--- | :--- | :--- |
| `01-docker-status.png` | Manquante | `docker compose --env-file .env --profile app ps` montrant `backend`, `postgres`, `mongo`, `redis` en `Up (healthy)` |
| `02-postgresql-health.png` | Présente sous le nom `02-docker-all-healthy.png.png` | Statut Docker / PostgreSQL prêt (renommage/ajout capture `psql` recommandés) |
| `03-mongodb-health.png` | Manquante | `mongosh` montrant `rs0`, les 3 collections avec validateurs et index |
| `04-redis-health.png` | Manquante | `redis-cli` montrant `PING`, `NOAUTH` anonyme et `NOPERM` sur `FLUSHALL` / `KEYS` |
| `05-roles-privileges-refus.png` | Manquante | Terminal prouvant les refus `safetrip_app DROP/DELETE trips`, `safetrip_readonly INSERT`, `safetrip_reader insert` |
| `06-backend-tests-17-17.png` | Manquante | Sortie complète de `npm test --prefix backend` affichant `17/17 pass` sur `5 suites` |
| `07-pg-ha-replication.png` | Manquante | `pg_stat_replication`, `pg_is_in_recovery()` avant/après `pg_promote()` |
| `08-mongo-rs-status.png` | Manquante | `rs.status()` à 3 membres et bascule `PRIMARY` après arrêt de `mongo-1` |
| `09-redis-ha-replication.png` | Manquante | `docker compose -f docker/ha/compose.redis.yml ps`, `INFO replication` et `SENTINEL masters` |
| `10-redis-sentinel-failover.png` | Manquante | `docker logs safetrip-redis-sentinel-1` montrant `+odown #quorum 3/2` et `+switch-master` |
| `11-redis-backend-sentinel-continuity.png` | Manquante | Requêtes backend avant/après coupure du master et reconnexion sans redémarrage |
| `12-postman-collection-m1-m6.png` | Manquante | Exécution Postman de [SafeTrip.postman_collection.json](file:///c:/Users/ayaso/Desktop/SafeTrip/postman/SafeTrip.postman_collection.json) (dossiers `00` à `07`) |
| `13-frontend-trips-itinerary-ui.png` | Manquante | Pages `dashboard.html`, `trip.html`, `members.html`, `itinerary.html` dans Chrome (375 px et 1280 px, console sans erreur) |
| `14-frontend-expenses-payments-ui.png` | Manquante | Pages `expenses.html` et `payments.html` montrant répartition, soldes nets, paiement et historique MongoDB |
| `15-replay-outbox-cli.png` | Manquante | Exécution réelle de `node scripts/replay-outbox.js` après simulation de panne MongoDB |
