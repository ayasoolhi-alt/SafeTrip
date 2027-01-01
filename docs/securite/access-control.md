# SafeTrip — Access Control & Database Least-Privilege Policy

This document defines the application-level RBAC rules (`OWNER`, `MEMBER`, `ACTIVE`, `LEFT`) and the database least-privilege account architecture required by the SafeTrip specification.

---

## 1. Application Authentication & Enforcement Principles

- **Server-Side Enforcement Only:** All authentication and authorization checks execute in backend middleware and services. The frontend never makes security decisions.
- **Session Handling:** Authenticated sessions rely on a server-generated token stored in an `HttpOnly`, `SameSite=Strict` cookie (`sid`) backed by Redis (`sess:{token}`, 2-hour sliding TTL).
- **Password & Rate-Limit Controls:** Passwords are hashed with `bcrypt` and never returned in JSON payloads. Failed login attempts are rate-limited in Redis (`rl:login:{email}`, returning `429 TOO_MANY`).
- **Membership Verification:** Every trip-scoped route must pass `requireMember(role)`, verifying in PostgreSQL that:
  1. The target trip exists and is not logically deleted (`deleted_at IS NULL`).
  2. The authenticated user has an `ACTIVE` row in `trip_members` for that `tripId`.
  3. The user's `role` satisfies the action's permission requirement.

---

## 2. Trip Roles (`OWNER` and `MEMBER`)

| Capability | `OWNER` | `MEMBER` | Notes |
| :--- | :--- | :--- | :--- |
| Create a trip | Assigned automatically on creation | — | Trip creation and `OWNER` membership row are committed in a single PostgreSQL transaction. |
| View trip details, members, itineraries, expenses, balances, journal | Yes | Yes | Requires `status = 'ACTIVE'`. |
| Update or logically delete trip | Yes | No (`403 FORBIDDEN`) | Restricted to `OWNER`. |
| Update trip supplementary details (`trip_details`) | Yes | **À valider par l'équipe** | Section 3 assigns trip modification to `OWNER`, while M2 (`PUT /api/trips/:tripId/details`) lists `200 400 503` without `403`. Confirm whether `OWNER`-only or editable by `MEMBER` (e.g., checklist items). |
| Manage contacts (`GET`/`POST`/`DELETE`) | Own contacts | Own contacts | Scoped to the authenticated user. |
| Create or list trip invitations | Yes | No (`403 FORBIDDEN`) | Invitations (`inv:{code}`) creation/listing are restricted to `OWNER`. |
| Cancel a trip invitation (`DELETE .../invitations/:id`) | Yes | **À valider par l'équipe** | Specification lists `204 404` on cancel; implied `OWNER` (or creator) per Section 3 (`OWNER` manages invitations). |
| Accept or refuse an invitation | — | Invited user only | Acceptance is restricted to the user whose email matches the invitation (`403` otherwise) and runs inside a transaction (`PENDING` → `ACCEPTED`, then `ACTIVE` member). |
| Remove a trip participant | Yes (`MEMBER` only) | No (`403 FORBIDDEN`) | An `OWNER` cannot be removed (`409 CONFLICT`). |
| View/create itineraries; add/edit/delete steps and activities | Yes | Yes *(subject to M4 clarification)* | Section 3 states `MEMBER` completes the itinerary. Whole-itinerary `PUT/DELETE` (`.../:itId`) and step/activity deletion rules (`MEMBER` vs. `OWNER`) are **À valider par l'équipe**. |
| Create itinerary notes | Yes | Yes | Section 3 states `MEMBER` completes the itinerary; `authorId` is recorded on each note. |
| Edit or delete an itinerary note (`PUT/DELETE .../notes/:noteId`) | **À valider par l'équipe** | **À valider par l'équipe** | M4 lists `403` and stores `authorId` on notes, but does not state whether `OWNER` can edit/delete another member's note (`authorId` only vs. `authorId` or `OWNER`). |
| Create expenses and record payments/reimbursements | Yes | Yes | Expense payers and payment counterparties must be `ACTIVE` trip members. Confirm `POST .../payments` always uses authenticated user as `from_user` (**À valider par l'équipe**). |
| Modify or logically delete an expense | Any trip expense | Own expenses only (`created_by`) | Explicitly specified in Section 3: modifiable by author or `OWNER`; otherwise `403 FORBIDDEN`. |
| Cancel a payment (`DELETE .../payments/:id`) | **À valider par l'équipe** | **À valider par l'équipe** | M6 lists `403` on logical cancellation (`cancelled_at`) but does not specify who may cancel (`from_user` only vs. `from_user` or `OWNER` vs. `OWNER` only). |

---

## 3. Membership Lifecycle (`ACTIVE` and `LEFT`)

- **`ACTIVE`:**
  - User is an active participant in the trip.
  - Passes `requireMember` authorization checks.
  - Appears as an eligible participant/payer for new expenses and payments.
- **`LEFT`:**
  - Applied when an `OWNER` removes a `MEMBER` from the trip (soft removal instead of deleting the membership row).
  - Immediately blocks access to all trip endpoints (`403 FORBIDDEN`).
  - Preserves all past expenses, expense shares, payments, and MongoDB `finance_journal` entries so historical balances remain accurate and auditable.

---

## 4. Database Least-Privilege Principle

**Strict Rule:** Application code (`backend/src/`) must **never** connect using `root`, `sa`, `admin`, `postgres`, or any database superuser account. Runtime configuration must use dedicated least-privilege application accounts, with all secrets stored only in local `.env` / untracked keyfiles outside Git.

### 4.1 PostgreSQL 16 Accounts

| Account | Intended Component | Granted Privileges | Explicitly Refused |
| :--- | :--- | :--- | :--- |
| `safetrip_app` | **Backend application runtime** (`PGUSER`) | `SELECT`, `INSERT`, `UPDATE`; `DELETE` strictly limited to tables that require physical deletion | `DROP`, `CREATE`, `ALTER`, superuser privileges |
| `safetrip_owner` | Schema initialization & migrations | Schema owner, DDL migrations | Never used by application runtime |
| `safetrip_readonly` | Read-only audit / demonstration | `SELECT` only | Any write (`INSERT`, `UPDATE`, `DELETE`, DDL) |
| `safetrip_repl` | Streaming replication (HA) | `REPLICATION` only | Reading or writing application tables |

- **Physical `DELETE` vs. Soft Deletion (`À valider par l'équipe`):**
  - Specified as logical deletion/deactivation in the cahier des charges: `trips` (`deleted_at`), `expenses` (`deleted_at`), `payments` (`cancelled_at`), `trip_members` (`status = 'LEFT'`), and `invitations` (`status = 'CANCELLED'`).
  - Tables with no soft-delete/status column in Section 7: `contacts` (physical removal via `DELETE /api/contacts/:userId`) and `expense_shares` (recomputing shares during `PUT .../expenses/:id`). Exact table-level `DELETE` grants for `safetrip_app` in `910/920/930_grants.sql` remain **À valider par l'équipe**.

### 4.2 MongoDB 7 Accounts

| Account | Intended Component | Granted Privileges | Explicitly Refused |
| :--- | :--- | :--- | :--- |
| `safetrip_app` | **Backend application runtime** (`MONGO_URI`) | `find`, `insert`, `update`, `remove` on database `safetrip` | `dropDatabase`, `createUser`, cluster admin operations |
| `mongoAdmin` | Cluster & user initialization | User and Replica Set administration | Never used by application runtime |
| `safetrip_reader` | Read-only audit / demonstration | `read` on database `safetrip` | Any write operation |

- **Replica Set Security:** HA cluster nodes authenticate internally with a shared keyfile (`--keyFile`), excluded from Git via `.gitignore`.

### 4.3 Redis 7.4 ACL Accounts

| Account | Intended Component | Granted Privileges | Explicitly Refused |
| :--- | :--- | :--- | :--- |
| `default` | Disabled in secured deployments | None | All anonymous connections |
| `safetrip_app` | **Backend application runtime** (`REDIS_USER`) | Read/write restricted to `sess:*`, `rl:*`, `inv:*`, `cache:*`, `idem:*` + `PING`, `INFO` | Dangerous/admin commands (`FLUSHALL`, `CONFIG`, `KEYS`) |
| `monitor` | Monitoring / health inspection | `INFO`, `PING`, `ROLE` | Any write or key-value mutation |
| `repl` / `sentinel` | Replication & Sentinel quorum | Replication and Sentinel surveillance commands only | Access to application data keys |

- **Sentinel vs. Master Auth Separation:** Consistent with [docs/configuration.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/configuration.md), Sentinel node authentication (`REDIS_SENTINEL_USER` optional, `REDIS_SENTINEL_PASSWORD`) is kept strictly separate from master/data-node authentication (`REDIS_USER`, `REDIS_PASSWORD`).
- **Open Redis ACL & Sentinel Decisions:**
  - **À valider par l'équipe:**
    - Whether Sentinel nodes use `requirepass` only (`REDIS_SENTINEL_PASSWORD`) or Redis 7 Sentinel ACLs (`REDIS_SENTINEL_USER` + `REDIS_SENTINEL_PASSWORD`), and whether `repl` and `sentinel` share one ACL definition or use separate credentials (`REDIS_REPL_*` vs. `REDIS_SENTINEL_*`).
    - Exact `users.acl.template` command rules for `safetrip_app` (including `PING`, `INFO`, and any handshake/cluster discovery commands required by `ioredis` such as `HELLO`, `AUTH`, `ROLE`, `SENTINEL` while refusing `FLUSHALL`, `CONFIG`, `KEYS`).
    - Whether local unauthenticated Redis runs (omitting `REDIS_USER`/`REDIS_PASSWORD`) are permitted for developer unit tests outside secured Docker runs.
  - **À valider par l'enseignante:**
    - Single-machine HA Redis Sentinel / MongoDB Replica Set / PostgreSQL replication demonstration (Section 26).
