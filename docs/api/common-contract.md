# SafeTrip — Common API & Data Contracts

This document defines the shared Phase 0 conventions and JSON/HTTP contracts across all SafeTrip modules (`auth`, `trips`, `members`, `itinerary`, `finance`).

---

## 1. Identifiers, Naming, Dates & Monetary Values

- **Identifiers:** All primary entity and cross-database correlation identifiers (`id`, `userId`, `tripId`) use **UUID v4**.
- **JSON Field Naming:** Request bodies, response payloads, and MongoDB document fields use **`camelCase`** (e.g., `tripId`, `userId`, `ownerId`, `startDate`, `endDate`, `budgetCents`, `amountCents`).
- **SQL Field Naming:** PostgreSQL table names and columns use **`snake_case`** (e.g., `trip_id`, `user_id`, `owner_id`, `start_date`, `end_date`, `budget_cents`, `amount_cents`).
- **Dates & Timestamps:** All dates and timestamps use **ISO 8601** format (e.g., `YYYY-MM-DD` for calendar dates; exact timestamp precision/timezone formatting such as UTC `YYYY-MM-DDTHH:mm:ss.sssZ` is proposed — **À valider par l'équipe**).
- **Monetary Values:** All monetary amounts (`budgetCents`, `amountCents`, `shareCents`) are represented strictly as **integer cents** (never floating-point numbers) to avoid rounding errors.
- **Currency (`Trip.currency`):** Defined in the shared `Trip` contract (`budgetCents`, `currency`), while expenses and payments store `amountCents`/`shareCents` without a separate currency field (single currency per trip). Exact currency format (e.g., ISO 4217 3-letter uppercase code), supported currency list, default currency when omitted on creation, and post-expense immutability are not specified in the cahier des charges (**À valider par l'équipe**).

---

## 2. Standard Response Formats

### 2.1 Success Responses

- **Single resource / object:**

```json
{
  "data": {}
}
```

- **Paginated list / collection:**

```json
{
  "data": [],
  "page": 1,
  "total": 0
}
```

- **Pagination parameters (À valider par l'équipe):** The cahier des charges specifies `{ "data": [], "page": 1, "total": 0 }` and a `page` parameter on list routes, but does not define a default page size (`limit`/`pageSize`), maximum page size limit, whether `limit` is included in the response metadata, or behavior for out-of-range `page` numbers.

- **Empty success (`204 No Content`):** Used when an action returns no body (such as logout or resource deletion/removal).

### 2.2 Error Response

All error responses share a single envelope produced by the centralized `errorHandler` middleware:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Message explicatif en français."
  }
}
```

- Error messages intended for the UI are written in French.
- Internal stack traces, SQL/driver internals, and secret details must never be exposed in API responses.

---

## 3. Canonical HTTP Status & Error Codes

| HTTP Status | Canonical `error.code` | Usage |
| :--- | :--- | :--- |
| `400` | `VALIDATION` | Invalid payload, malformed JSON, invalid UUID/date range, negative/non-integer monetary value, or invalid query parameter. |
| `401` | `UNAUTHENTICATED` | Missing, invalid, or expired `sid` session cookie, or invalid login credentials. |
| `403` | `FORBIDDEN` | Authenticated user lacks required trip membership (`ACTIVE`), `OWNER` privilege, or author ownership. |
| `404` | `NOT_FOUND` | Requested entity or invitation code does not exist or has been logically deleted/cancelled. |
| `409` | `CONFLICT` | Uniqueness or state conflict (e.g., duplicate email or contact, optimistic `version` conflict on itinerary, double invitation acceptance, removing trip `OWNER`, or payment exceeding remaining debt). |
| `429` | `TOO_MANY` | Rate limit exceeded (e.g., repeated failed login attempts tracked in Redis). |
| `503` | `UNAVAILABLE` | Required backing datastore unavailable (e.g., PostgreSQL unavailable, Redis down for sessions/invitations/idempotency, or MongoDB down for itineraries/trip details/journal reads). |

---

## 4. Shared Core JSON Shapes

Defined in the SafeTrip specification (Section 17) as the common contract across modules:

- **User:** `{ id, name, email, phone }` *(sensitive fields such as password hashes are never returned)*
- **Trip:** `{ id, ownerId, title, destination, startDate, endDate, budgetCents, currency, description }`
- **Member:** `{ userId, name, role, status }`

---

## 5. Transport, Session & Safety Conventions

- **Session Cookie:** Authenticated sessions use an `HttpOnly`, `SameSite=Strict` cookie named `sid` mapped to Redis key `sess:{token}` with a 2-hour sliding TTL (7200 s). *(Proposal aligned with [docs/configuration.md](file:///c:/Users/ayaso/Desktop/SafeTrip/docs/configuration.md): environment overrides `SESSION_COOKIE_NAME` and `SESSION_TTL_SECONDS` — **À valider par l'équipe**).*
- **Idempotency:** Payment creation requests use the `Idempotency-Key` HTTP header backed by Redis `idem:{userId}:{key}`.
- **Output Escaping:** Frontend views must escape dynamic user-supplied strings before rendering to prevent XSS.
