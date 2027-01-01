# SafeTrip — System & Backend Architecture

This document summarizes the agreed architecture of SafeTrip across the frontend, backend layers, and three database engines, aligned with [docs/configuration.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/configuration.md).

---

## 1. High-Level Topology

```text
Browser (HTML · CSS · JavaScript · Bootstrap 5)
   │  REST / JSON (same-origin)
   ▼
Backend (Node.js 22 + Express)
   ├──► PostgreSQL 16 (pg)       — Relational source of truth
   ├──► MongoDB 7 (mongodb)      — Document store (Replica Set rs0)
   └──► Redis 7.4 (ioredis)      — Sessions, TTL codes, cache, idempotency, counters
```

- **Strict Three-Database Constraint:** Exactly three database engines are used (`PostgreSQL 16`, `MongoDB 7`, `Redis 7.4`), via their native drivers (`pg`, `mongodb`, `ioredis`), with **no SQLite**, **no fourth database**, and **no ORM**.
- **Same-Origin Frontend:** Static pages under `frontend/` are served by Express on the same origin. The frontend performs zero authorization decisions and consumes real backend APIs (no mock data).

---

## 2. Backend Layer Pipeline

Every feature module (`backend/src/modules/{auth, trips, members, itinerary, finance}/`) follows the five-layer request flow:

`Route → Middleware → Controller → Service → Repository`

1. **Route:** Declares endpoint paths, attaches middleware, and delegates to a controller.
2. **Middleware (`backend/src/middleware/`):** Enforces shared cross-cutting concerns:
   - `requireAuth`: Reads the `sid` cookie and verifies `sess:{token}` in Redis.
   - `requireMember(role)`: Verifies `ACTIVE` trip membership and non-deleted trip state in PostgreSQL.
   - Input validation and centralized `errorHandler` formatting.
3. **Controller:** Parses validated HTTP inputs, invokes the service layer, and sends standardized `{ "data": ... }` responses.
4. **Service:** Implements business logic, permission checks, SQL transaction boundaries, cross-database workflows, outbox emission, and cache invalidation.
5. **Repository:** Executes parameterized SQL queries (`pg`), document operations (`mongodb`), or key-value commands (`ioredis`) for a single datastore only.

---

## 3. Separated Database Responsibilities

| Engine | Role in SafeTrip | Owned Data & Guarantees |
| :--- | :--- | :--- |
| **PostgreSQL 16** | Relational source of truth | Users, contacts, trips, `trip_members` (`OWNER`/`MEMBER`, `ACTIVE`/`LEFT`), invitation statuses, expenses, expense shares, payments, and `finance_outbox`. Enforces foreign keys, CHECK constraints, ACID transactions, advisory locks (`pg_advisory_xact_lock`), and financial balance aggregations. |
| **MongoDB 7** | Flexible document store (`safetrip` DB) | Nested trip details (`trip_details`: tags, practical info, checklist), structured `itineraries` (daily steps, activities, notes, optimistic `version`), and the append-only `finance_journal` audit log. |
| **Redis 7.4** | In-memory key-value & TTL store | Sliding sessions (`sess:{token}`), login rate-limit counters (`rl:login:{email}`), expiring invitation codes (`inv:{code}`), reconstructible read caches (`cache:trip:{tripId}`, `cache:itin:{tripId}`, `cache:balances:{tripId}`), and payment idempotency records (`idem:{userId}:{key}`). |

---

## 4. Cross-Database Rules & Synchronization

- **No Direct Database-to-Database Communication:** PostgreSQL, MongoDB, and Redis never connect to or query one another directly.
- **Shared Identifiers:** Records across PostgreSQL, MongoDB, and Redis are linked solely via shared UUID v4 identifiers (`tripId` and `userId`).
- **Backend Orchestration:** The Express backend exclusively handles authentication, authorization, validation, transaction coordination, outbox replay, and cache management.
- **Write & Cache Invalidation Rule:**
  1. Write to the authoritative source of truth first (PostgreSQL and/or MongoDB).
  2. Only after the source-of-truth write succeeds, invalidate (`DEL`) the corresponding Redis cache key(s).
  3. Each module owns and invalidates only its own cache keys. All Redis caches are reconstructible from the source of truth.
- **Read Path Rule:**
  1. Authenticate (`requireAuth`) and verify authorization in PostgreSQL (`requireMember`).
  2. Check Redis cache (if Redis is available).
  3. On cache miss, load from the source of truth (PostgreSQL / MongoDB) and populate Redis with the configured TTL.
- **Outbox Synchronization & Soft Deletion:**
  - Financial events written inside a PostgreSQL transaction are also recorded in `finance_outbox` so `finance_journal` in MongoDB can be updated reliably and replayed (`scripts/replay-outbox.js`) after any temporary MongoDB outage.
  - Trips, expenses, payments, and removed members (`status = LEFT`) use logical deletion/deactivation to preserve financial history and avoid destructive cross-module calls.

---

## 5. Connection Management & Startup Resilience

Database connections live under `backend/src/config/` (`env.js`, `postgres.js`, `mongodb.js`, `redis.js`) with connection pool `max: 10` (PostgreSQL) and `5000 ms` connection/selection timeouts as documented in [docs/configuration.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/configuration.md):

- **PostgreSQL:** Required for normal application startup; unavailability prevents core operations (`503`).
- **MongoDB & Redis:** Outages are handled gracefully where possible; operations that strictly depend on an unavailable store return HTTP `503` (`UNAVAILABLE`), while reconstructible Redis read caches are bypassed when safe.

---

## 6. Unresolved Architectural Decisions

- **À valider par l'équipe:**
  - Startup policy details (`server.js` failing fast if PostgreSQL is unreachable vs. retry loop, and how `finance_outbox` replay via `scripts/replay-outbox.js` is triggered after MongoDB recovery—manual CLI vs. periodic background check).
  - Exact degraded-mode rules when Redis fails during non-critical reads vs. mandatory security/idempotency writes.
- **À valider par l'enseignante (Cahier des Charges, Section 26):**
  - Acceptance of manual PostgreSQL failover (`pg_promote()`).
  - Running multi-node HA topologies for all three database engines on a single host machine.
  - Choice of defense technical focus (Option B) and exact J-7 deliverable format.
