# SafeTrip — Configuration & Connection Policy

This document records the agreed Phase 0 configuration decisions for the SafeTrip backend (`backend/src/config/` and root `.env.example`).

---

## 1. Environment File & Validation

- Runtime configuration is read from the repository root `.env` file (`SafeTrip/.env`, copied locally from `.env.example` and excluded from Git).
- `backend/src/config/env.js` loads `../../../.env` via `dotenv` and performs strict validation:
  - Numeric settings (`PORT`, `PGPORT`, `REDIS_PORT`, `SESSION_TTL_SECONDS`, and ports inside `REDIS_SENTINELS`) must be strict base-10 integers within valid bounds (values such as `"3000abc"` are rejected).
  - Never commit real passwords, ACL secrets, or MongoDB keyfiles to Git.

---

## 2. PostgreSQL Configuration (`pg`)

- Managed in `backend/src/config/postgres.js` using lazy `Pool` creation (`getPool()`, `connect()`, `close()`).
- Initial agreed pool and timeout settings:
  - `max`: `10`
  - `connectionTimeoutMillis`: `5000` (5000 ms)
  - `idleTimeoutMillis`: `30000`
- Required environment variables: `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` (connecting as the least-privilege application role `safetrip_app`).

---

## 3. MongoDB Configuration (`mongodb`)

- Managed in `backend/src/config/mongodb.js` using a shared `MongoClient` (`connect()`, `getDb()`, `getClient()`, `close()`).
- Initial agreed timeout settings:
  - `serverSelectionTimeoutMS`: `5000` (5000 ms)
  - `connectTimeoutMS`: `5000` (5000 ms)
- Required environment variables: `MONGO_URI`, `MONGO_DB` (`safetrip`, Replica Set `rs0`, least-privilege application role `safetrip_app`).
- **Development Docker Single-Node Replica Set (`rs0`) Connection URIs:**
  - The Docker Compose `mongo` service initiates `rs0` with member host `mongo:27017` and stores the replica-set keyfile on a dedicated persistent volume (`mongoconfig:/data/configdb`, mode `0400`, owner `mongodb:mongodb`).
  - **When running the backend on the host machine (outside Docker):** Use `localhost:27018` and `directConnection=true` because `mongo:27017` does not resolve on the host and host port `27017` may conflict with a local host `mongod` service:
    `mongodb://<user>:<password>@localhost:27018/safetrip?directConnection=true&authSource=<authDb>`
    *(During P0-03 before P0-06 creates least-privilege DB users, only `MONGO_ADMIN_USER` exists in `admin`; once `safetrip_app` is created in `safetrip`, use `safetrip_app` with `authSource=safetrip`.)*
  - **When running the backend inside Docker Compose (`safetrip-net`):** `mongo:27017` resolves on the Docker bridge network, so `MONGO_URI` changes to use the service hostname and `replicaSet=rs0`:
    `mongodb://<user>:<password>@mongo:27017/safetrip?replicaSet=rs0&authSource=safetrip`

---

## 3.1 Docker Compose Development Host-Port Overrides

To prevent conflicts with existing host services (such as local PostgreSQL on `5432` or local MongoDB on `27017`), `docker-compose.yml` binds containers only on `127.0.0.1` and supports optional host-port override variables in `.env`:

| Variable | Default Host Port | Container Port | Notes |
| :--- | :--- | :--- | :--- |
| `PG_HOST_PORT` | `5433` | `5432` | When running the backend on the host against Docker Postgres, set `PGPORT=5433`. Inside Docker, use `PGHOST=postgres` and `PGPORT=5432`. |
| `MONGO_HOST_PORT` | `27018` | `27017` | Matches the host-side `localhost:27018` `MONGO_URI` above. Inside Docker, use `mongo:27017`. |
| `REDIS_HOST_PORT` | `6379` | `6379` | When running the backend on the host, `REDIS_PORT=6379`. Inside Docker, use `REDIS_HOST=redis` and `REDIS_PORT=6379`. |

---

## 4. Redis Configuration, ACL & Sentinel Authentication (`ioredis`)

- Managed in `backend/src/config/redis.js` using a lazy `ioredis` client (`getClient()`, `connect()`, `close()`) with `lazyConnect: true`, `connectTimeout: 5000`, `commandTimeout: 5000`, `maxRetriesPerRequest: 2`, and `enableReadyCheck: true`.

### 4.1 Separation of Master vs. Sentinel Authentication

- **Master / standalone Redis authentication:** Uses `REDIS_USER` (`options.username`) and `REDIS_PASSWORD` (`options.password`). In Sentinel mode, `options.role` is `'master'`.
- **Sentinel node authentication:** Uses `REDIS_SENTINEL_USER` (optional, `options.sentinelUsername`) and `REDIS_SENTINEL_PASSWORD` (`options.sentinelPassword`).
- Sentinel credentials are kept completely independent from Redis master credentials.
- If `REDIS_USER` is set, `REDIS_PASSWORD` is required. If `REDIS_SENTINEL_USER` is set, `REDIS_SENTINEL_PASSWORD` is required.

### 4.2 ACL Policy: Secured Deployment vs. Local Development

- **Final secured deployment (Docker / HA / production):**
  - The Redis `default` user is disabled (`user default off`).
  - ACL credentials (`REDIS_USER=safetrip_app` and `REDIS_PASSWORD`) are mandatory.
  - `database/redis/users.acl.template` restricts `safetrip_app` via `-@all` to only the required key-value/TTL/counter/connection commands (`get`, `set`, `mget`, `del`, `unlink`, `exists`, `expire`, `pexpire`, `ttl`, `pttl`, `incr`, `decr`, `ping`, `info`, `auth`, `hello`, `quit`) scoped strictly to `~sess:*`, `~rl:*`, `~inv:*`, `~cache:*`, and `~idem:*`.
  - Passwords are validated in `scripts/redis-entrypoint-acl.sh` (rejecting empty values, whitespace, and control characters) and written as SHA-256 hashes (`#<sha256>`) into `/tmp/users.acl` inside the container (`0600`, owner `redis:redis`).
  - In Sentinel HA mode, Sentinel authentication (`REDIS_SENTINEL_PASSWORD`, and optional `REDIS_SENTINEL_USER` when Sentinel ACLs are used) must also be configured separately from master credentials.
- **Local development (standalone):**
  - Standard local setups using the project's ACL configuration should set `REDIS_USER` and `REDIS_PASSWORD` in `.env` with `REDIS_SENTINELS` and `REDIS_SENTINEL_USER` left empty.
  - When testing against a local non-ACL Redis instance, `REDIS_USER` may be left empty (and `REDIS_PASSWORD` left empty only if local Redis has no password configured).

---

## 5. Startup & Outage Behavior Policy (Documented Only — Not Yet Implemented)

- **PostgreSQL (Required at Startup):**
  - PostgreSQL is the relational source of truth for users, trips, memberships, and financial balances.
  - Normal application startup requires a successful PostgreSQL connection before accepting traffic.
- **MongoDB and Redis (Graceful Degradation / HTTP `503`):**
  - MongoDB and Redis outages must be handled gracefully where possible rather than crashing the application process.
  - Endpoints and operations that depend on an unavailable service must fail cleanly and return HTTP `503` (`UNAVAILABLE`) with a standardized error response (e.g., itineraries/trip details when MongoDB is down; sessions, invitation codes, or payment idempotency checks when Redis is down, while read caches are bypassed when safely permitted by the architecture).
  - *Implementation note:* This startup and HTTP `503` handling will be wired later in `backend/src/server.js`, `backend/src/app.js`, and shared middleware; no HTTP logic is implemented at this stage.
