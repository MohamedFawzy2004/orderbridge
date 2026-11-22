# 07 — API Contracts

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — no endpoint exists |
| Date | 2026-11-08 |
| Ownership | `packages/contracts` (Zod) is the single source; OpenAPI 3.1 document generated from it in M1 and committed; drift check in CI |
| Inputs | [02](02_REQUIREMENTS.md) (FR, permissions, state machines), [06](06_DATABASE_ERD.md) |
| Standards | RFC 9457 Problem Details (RESEARCH-VALIDATED, RL-13) |

No provider (WooCommerce, Bosta) endpoint is defined here; provider calls are described in [08_INTEGRATIONS.md](08_INTEGRATIONS.md) only from cited sources.

## 1. General conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1`; breaking changes → `/api/v2` with deprecation window ≥ 1 milestone |
| Workspace scoping | Path segment `/workspaces/{workspaceId}/…`; server verifies active membership of the session user; mismatch → **404** |
| Auth | Session cookie `ob_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`); no bearer tokens for browser |
| CSRF | All non-GET requests require header `X-OB-CSRF` matching the session-bound token **and** an allowed `Origin` (SEC-006). Exceptions: `/api/v1/webhooks/*` ignores cookies and is authenticated by HMAC only; pre-session endpoints (`auth/login`, `auth/register`, `auth/password-reset/*`) require the `Origin` check only. `invitations/preview` and `invitations/accept` run on a session and require the token like every other session request (M1 hardening, D-01) |
| Content type | `application/json; charset=utf-8`; uploads `multipart/form-data` (single file field) |
| IDs | UUID strings; never sequential |
| Money | `{ "amountMinor": "95000", "currency": "EGP" }` — `amountMinor` serialized as **string** of an integer to avoid JS number precision issues |
| Time | RFC 3339 UTC strings (`2026-11-08T10:15:00Z`); server also returns `workspaceTimezone` in workspace payloads |
| Request ID | Server generates `X-Request-Id` (or accepts a valid client UUID) and returns it on every response and in problem details `instance` |
| Idempotency | `Idempotency-Key` header (UUID) — **required** on POST creates, imports, commits and every financial command; optional elsewhere; stored 24 h per `(workspace, user, key)` |
| Concurrency | Mutations on versioned aggregates require `expectedVersion` in body; `ETag: W/"{version}"` returned on reads |
| Rate limits | Per-IP and per-user buckets (SEC-004); `429` with `Retry-After` |
| Body caps | JSON 256 KB; uploads 5 MB; webhooks 1 MB |
| Unknown fields | Rejected (`.strict()` Zod) → 422 — prevents mass assignment (SEC-011) |

### 1.1 Success envelope

Single resource:
```json
{ "data": { "id": "…", "version": 3, "...": "..." } }
```
Collection:
```json
{
  "data": [ { "id": "…" } ],
  "page": { "nextCursor": "eyJ…", "hasMore": true, "limit": 50 }
}
```
Command with per-item results (bulk):
```json
{ "data": { "succeeded": ["id1"], "failed": [ { "id": "id2", "code": "VERSION_CONFLICT", "detail": "…" } ] } }
```

### 1.2 Cursor pagination
- `?limit=` 1–100 (default 50); `?cursor=` opaque, base64url of signed JSON `{sortKey values, id, filterHash}`.
- Cursor bound to filter hash: changing filters with an old cursor → 400 `CURSOR_FILTER_MISMATCH`.
- Sort keys are whitelisted per endpoint; stable tie-breaker `id` always appended.
- No `total` count by default (expensive); `?includeCount=true` allowed on list endpoints with ≤ 10k scoped rows.

## 2. Error model (RFC 9457)

`Content-Type: application/problem+json`

```json
{
  "type": "https://orderbridge.invalid/problems/illegal-transition",
  "title": "Transition not allowed",
  "status": 409,
  "detail": "Order cannot move from CLOSED to CANCELLED.",
  "instance": "urn:request:0193a7c2-…",
  "code": "ILLEGAL_TRANSITION",
  "currentState": "CLOSED",
  "allowedTransitions": []
}
```

`orderbridge.invalid` is a placeholder (reserved TLD) until a domain exists (DR-001). Validation errors add `errors: [{ "pointer": "/items/0/quantity", "code": "TOO_SMALL", "message": "…" }]`.

| HTTP | `code` | When |
|---|---|---|
| 400 | `MALFORMED_REQUEST`, `CURSOR_FILTER_MISMATCH` | Unparseable JSON, bad cursor |
| 401 | `UNAUTHENTICATED`, `MFA_REQUIRED` | No/expired session; privileged action needs MFA |
| 403 | `FORBIDDEN`, `CSRF_FAILED`, `SEPARATION_OF_DUTIES`, `DEMO_RESTRICTED` | Member lacks permission; CSRF/origin; importer approving; an action switched off in the fictional demo (M8, DR-058) |
| 404 | `NOT_FOUND` | Missing **or other-tenant** resource (indistinguishable) |
| 409 | `VERSION_CONFLICT`, `ILLEGAL_TRANSITION`, `DUPLICATE`, `ALREADY_CLAIMED`, `OVER_ALLOCATION`, `LAST_OWNER` | Concurrency / state / uniqueness |
| 410 | `INVITATION_INVALID` | Expired/revoked invitation |
| 413 | `PAYLOAD_TOO_LARGE` | Body/file caps |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong upload type |
| 422 | `VALIDATION_FAILED`, `IDEMPOTENCY_KEY_REUSED`, `QUANTITY_CAP_EXCEEDED`, `REFUND_CAP_EXCEEDED`, `UNKNOWN_FIELD` | Semantic validation |
| 429 | `RATE_LIMITED` | With `Retry-After` |
| 422 | `EXPORT_TOO_LARGE` (M7 slice 7) | A CSV export whose filters match more than 5,000 rows; extension `limit: 5000`. Nothing is written or audited |
| 500 | `INTERNAL` | No stack traces or SQL in body; request ID only |
| 503 | `UNAVAILABLE` | Readiness failing / maintenance |

Rules: 403 vs 404 — if the caller is a member of the workspace but lacks the permission → 403; if the resource is in another workspace or the caller is not a member → 404.

## 3. Endpoint inventory

Permission keys refer to [02 §5](02_REQUIREMENTS.md#5-permission-matrix-proposed-default--dr-019). `WS` = `/api/v1/workspaces/{workspaceId}`. `IK` = Idempotency-Key required. `V` = `expectedVersion` required.

### 3.1 Identity (`identity`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| POST | `/api/v1/auth/register` | public (rate-limited) | creates user; email verification (M1) | FR-004 |
| POST | `/api/v1/auth/login` | public | generic failure body | FR-001 |
| POST | `/api/v1/auth/logout` | session | | FR-002 |
| GET | `/api/v1/auth/session` | session | user, memberships, CSRF token. `?peek=true` reads without counting as activity (idle limit unchanged); used only by the expiry warning (M1 final review F-01) | FR-001, SEC-002 |
| GET | `/api/v1/auth/sessions` | session | own sessions | FR-002 |
| DELETE | `/api/v1/auth/sessions/{sessionId}` | session (own) | revoke | FR-002 |
| POST | `/api/v1/auth/sessions/revoke-all` | session | | FR-002 |
| POST | `/api/v1/auth/password-reset/request` | public | identical response | FR-003 |
| POST | `/api/v1/auth/password-reset/confirm` | token | revokes sessions | FR-003 |
| POST | `/api/v1/auth/mfa/challenge` | public (signed challenge token, 5 min) | Second sign-in step: `{ challengeToken, code \| recoveryCode }` → session. 410 when the token expired, was tampered with or the password changed since; 422 `MFA_CODE_INVALID`; 429 after 5 wrong codes (per user) | FR-010 |
| GET | `/api/v1/auth/mfa` | session | `{ enrolled, enrolledAt, recoveryCodesRemaining, verifiedUntil }` | FR-010 |
| POST | `/api/v1/auth/mfa/totp/enroll` | session | `{ password }` → `{ secret, otpauthUri, issuer, accountName }` (no QR, D-2); 409 when already on; 503 when no encryption key is configured | FR-010 |
| POST | `/api/v1/auth/mfa/totp/confirm` | session | `{ code }` → `{ recoveryCodes[10], session }`; every session of the user is rotated, the new one is verified | FR-010 |
| POST | `/api/v1/auth/mfa/verify` | session | Step-up: `{ code \| recoveryCode }` → `{ verifiedUntil, recoveryCodesRemaining }` (15-minute window) | FR-010 |
| POST | `/api/v1/auth/mfa/recovery-codes` | session | `{ code }` (app code only) → 10 new codes; the old ones are revoked | FR-010 |
| POST | `/api/v1/auth/mfa/disable` | session | `{ password, code \| recoveryCode }` → new session; every session rotated | FR-010 |

`POST /auth/login` answers either a session or `{ mfaRequired: true, challengeToken, expiresAt }` (M7 slice 4).

**Step-up (401 `MFA_REQUIRED`, M7 D-2).** Checked after validation and before the idempotency claim, so a refused request changes nothing and can be retried with the same key. The problem body carries `mfaEnrolled` (boolean). Rule `policy`: applies when the workspace has `requireMfa` on and the caller is OWNER or FINANCE: `PATCH`/`DELETE WS/members/{id}`, `POST WS/invitations`, integration connect / `PUT …/secrets` / disable, COD statement review `APPROVE`/`FINALIZE`, adjustment create and review `APPROVE`/`FINALIZE`. Rule `always`: `PATCH WS/settings` when the body contains `requireMfa`. A code is good for 15 minutes from the last verification (`sessions.mfa_verified_at`).

### 3.2 Workspaces and members (`workspaces`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| POST | `/api/v1/workspaces` | session | IK; creator becomes OWNER | FR-004 |
| GET | `WS` | any member | settings incl. timezone | FR-009 |
| PATCH | `WS/settings` | `workspace.settings.manage` | V; optional `requireMfa` (M7: always needs a verified code) | FR-009, FR-010 |
| GET/PUT | `WS/business-calendar` | read: member; write: `workspace.settings.manage` | | FR-009 |
| GET/PUT | `WS/sla-policies` | read: OWNER, OPS; write: `workspace.settings.manage` | | FR-009 |
| GET | `WS/members` | OWNER, OPS (names only for OPS) | | FR-006 |
| POST | `WS/invitations` | `member.manage` | IK | FR-005 |
| DELETE | `WS/invitations/{id}` | `member.manage` | revoke | FR-005 |
| POST | `/api/v1/invitations/accept` | session + token | verified session email must equal the invited email, else 410 (DR-024) | FR-005 |
| PATCH | `WS/members/{membershipId}` | `member.manage` | role change; V | FR-006 |
| DELETE | `WS/members/{membershipId}` | `member.manage` | remove; reassigns exceptions | FR-006 |
| GET | `WS/audit-events` | `audit.read` (scoped) | filters: actor, action, target, from, to | FR-008 |

### 3.3 Customers and orders (`customers`, `orders`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET | `WS/orders` | `order.read` | filters: `status`, `from`, `to`, `paymentMethod`, `hasOpenException`, `carrierAccountId`, `q`; sort: `placedAt`, `updatedAt` | FR-013 |
| POST | `WS/orders` | `order.create` | IK; creates `DRAFT` | FR-011 |
| GET | `WS/orders/{orderId}` | `order.read` | PII masked per role | FR-014 |
| GET | `WS/orders/{orderId}/timeline` | `order.read` | cursor by time | FR-014 |
| POST | `WS/orders/{orderId}/transitions` | `order.transition` | body `{ "to": "ON_HOLD", "reason": "…", "expectedVersion": 4 }`; IK | FR-015 |
| POST | `WS/orders/{orderId}/notes` | `note.create` | IK | FR-017 |
| POST | `WS/customers/{customerId}/reveal` | `customer.pii.reveal` | returns `{phone, address}` once; audited; `Cache-Control: no-store` | FR-016 |
| POST | `WS/imports` | `order.import` / `shipment.import_events` | multipart; `kind=ORDERS|SHIPMENT_EVENTS`; IK; returns batch in `UPLOADED` | FR-012, FR-019 |
| POST | `WS/imports/{batchId}/preview` | same | body: mapping profile, encoding confirmation; → `PARSED` with diagnostics | FR-012 |
| GET | `WS/imports/{batchId}/rows` | same | paginated diagnostics | FR-012 |
| POST | `WS/imports/{batchId}/commit` | same | body `{ "mode": "ALL_OR_NOTHING" | "VALID_ROWS_ONLY" }`; IK | FR-012 |
| POST | `WS/imports/{batchId}/discard` | same | | FR-012 |
| GET/POST | `WS/mapping-profiles` | read: `order.import` / `shipment.import_events` / `cod.statement.import` by `kind`; write: same | POST creates a new version (never edits); IK | FR-012, FR-019, FR-037 |
| GET | `WS/imports/{batchId}/error-report` | same | CSV, formula-safe | FR-012 |

#### 3.3.1 M2 as built (2026-11-08): differences from the table above

The generated contract is [`docs/api/openapi.json`](api/openapi.json): 34 paths, 38 operations, checked in CI by `npm run openapi:check`. Each difference below is recorded as a proposed decision for owner approval ([18](18_DECISION_REGISTER.md) DR-028 to DR-035). Nothing below changes an approved rule.

| Area | Planned above | As built in M2 | Decision |
|---|---|---|---|
| Upload | `POST WS/imports`, multipart, `kind` | Raw request body (`Content-Type: text/csv`), `?fileName=`, 5 MB cap, magic-byte rejection of binary files. Only `kind = ORDERS` exists in M2 | DR-028 (M2-D1) |
| Batch status | not listed | `GET WS/imports/{batchId}` returns the batch, counts, version and preview revision (wizard resume via `?batch=`) | DR-028 |
| Preview body | mapping profile, encoding confirmation | `{ encoding, delimiter, dateFormat, mapping, expectedVersion }`. The confirmed mapping is stored on the batch; `mapping_profiles` and `WS/mapping-profiles` are **not built** in M2 | DR-034 (M2-D7) |
| Commit body | `{ mode }`, IK | `{ mode, previewRevision, expectedVersion }`, IK. A stale preview or batch version → 409 `VERSION_CONFLICT` | — |
| Order edit | not listed | `PATCH WS/orders/{orderId}` with `expectedVersion`: `MANUAL` orders in `DRAFT` only; writes an `order_revisions` row with changed field names, no PII values | DR-030 (M2-D3) |
| List filters | `status, from, to, paymentMethod, hasOpenException, carrierAccountId, q` | `status` (list), `paymentMethod`, `source`, `from` (inclusive) and `to` (exclusive), ISO with offset (the UI sends the next local midnight for an inclusive end date), `q` (order number, external-ID prefix, or customer name; `%`/`_` matched literally), `phoneLast4`, `sort` (`placedAt:desc|asc`, `updatedAt:desc`), `limit` 1–100 default **50**, `cursor`, `includeCount`. `hasOpenException` and `carrierAccountId` → 422 `UNKNOWN_FIELD` until M3. A cursor is signed and bound to its filters → 400 `CURSOR_FILTER_MISMATCH` | — |
| Phone search | not listed | `phoneLast4` only for roles with `customer.pii.reveal`; others 403 | DR-032 (M2-D5) |
| Timeline | cursor by time | Returns the order's whole timeline (status history, revisions, notes) in one response. Cursor pagination is **not built**; acceptable while M2 timelines are short, needed before shipment events (M3) | DR-035 |
| Reveal | audited, `no-store` | Also rate limited **per user** (`RATE_LIMIT_REVEAL_PER_15_MIN`, default 30). SUPPORT_AGENT is denied in M2: its reveal depends on an assigned exception or return, which do not exist yet | — |
| Money | — | Every amount is a decimal **string of integer minor units** (`"100000"` = EGP 1,000.00), never a JSON number | — |

New problem code in use: `ILLEGAL_TRANSITION` (409), already listed in §2.

#### 3.3.2 M2 hardening (2026-11-09): mapping profiles and timeline pages

After the owner's decisions of 2026-11-09 (DR-034 and DR-035(b) deferrals rejected), the "not built" rows for preview mapping profiles and the timeline in §3.3.1 are superseded. [`docs/api/openapi.json`](api/openapi.json) now has 35 paths and 40 operations.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `WS/mapping-profiles` | `order.import` | Latest version of each profile name, sorted by name. `{ data: MappingProfile[] }` |
| POST | `WS/mapping-profiles` | `order.import` (IK) | `{ kind: "ORDERS", name, config: { delimiter, dateFormat, mapping } }`, strict. Saving an existing name creates the next version (201). Mapping must cover the required columns (422 `REQUIRED` at `/config/mapping/<field>`). Name 1–80 characters after trimming, no control characters. 1,000 rows per workspace (422 `LIMIT_REACHED`). Audited as `mapping_profile.created` |
| POST | `WS/imports/{batchId}/preview` | `order.import` | Optional `mappingProfileId`. Accepted only when `delimiter`, `dateFormat` and `mapping` equal that profile version; otherwise 422 `MAPPING_PROFILE_MISMATCH` at `/mappingProfileId`. An unknown id, or one from another workspace, gives the same 422 `NOT_FOUND`. A preview without it clears the link. The batch returns `mappingProfile: { id, name, version } | null` |
| GET | `WS/orders/{orderId}/timeline` | `order.read` | Query `limit` 1–100 (default 50), `cursor`. Response `{ data, page: { nextCursor, hasMore, limit } }` (replaces `truncated`). Newest first by exact database time (microseconds), then id. The cursor is signed, separate from list cursors, and bound to the order: another order's cursor → 400 `CURSOR_FILTER_MISMATCH`; a forged, altered or list cursor → 400 `MALFORMED_REQUEST`; `limit` out of range → 422 |

**Import review and contact details (DR-036, SR-1).** `GET WS/imports/{batchId}/rows` returns in `values` only the mapped columns; the phone column is masked like an order (`+20 1•• ••• •321`) and the street-line column is `•••`; unmapped columns are omitted (the field and its type are unchanged). `GET WS/imports/{batchId}/error-report` keeps the original cells and is a contact reveal: it needs `customer.pii.reveal` as well as `order.import` (403 otherwise), counts against the per-user reveal limit (429), and writes audit `import.error_report.downloaded` (security category, batch id and row count, no values). Every `WS/imports…` response carries `Cache-Control: no-store`.

Profiles never change: there is no PATCH or DELETE. Roles without `order.import` get 403; a member of another workspace gets 404 for the workspace path.

### 3.4 Shipments (`shipments`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET/POST | `WS/carrier-accounts` | read: OWNER, OPS, FIN; write: `shipment.manage` | `adapterMode` ∈ `CSV`, `SIMULATED` | FR-050 |
| GET | `WS/carrier-accounts/{id}/status-mappings` | `status_mapping.manage` or read for OPS | current version | FR-020 |
| POST | `WS/carrier-accounts/{id}/status-mappings/versions` | `status_mapping.manage` | new version; IK | FR-020 |
| POST | `WS/carrier-accounts/{id}/re-evaluate-unmapped` | `status_mapping.manage` | enqueues job; explicit | FR-020 |
| GET | `WS/shipments` | `order.read` | filters: status, carrier, stuck, from/to | FR-013 |
| POST | `WS/orders/{orderId}/shipments` | `shipment.manage` | IK | FR-018 |
| GET | `WS/shipments/{shipmentId}` | `order.read` | includes events (paginated) | FR-014 |
| POST | `WS/shipments/{shipmentId}/transitions` | `shipment.manage` | only `CANCELLED` (S2) and declared `LOST` (S5); V; IK | FR-018 |

### 3.5 Exceptions (`exception-center`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET | `WS/exceptions` | `exception.read` | tabs via `view=mine|unassigned|breached|snoozed|all`; filters: type, category, severity, carrier, assignee; ordering fixed (§6.3.3); returns `counts` per view | FR-024 |
| POST | `WS/exceptions` | `exception.create` | `MANUAL` only; IK | FR-023 |
| GET | `WS/exceptions/{id}` | `exception.read` | with actions | FR-026 |
| POST | `WS/exceptions/{id}/assign` | `exception.assign` | `{ "assigneeUserId": "…" | null (self-claim), "expectedVersion": n }`; 409 `ALREADY_CLAIMED` | FR-025 |
| POST | `WS/exceptions/{id}/transitions` | `exception.transition` / `close` / `reopen` | `{ "to": "RESOLVED", "resolutionCode": "…", "note": "…", "followUpAt": "…", "expectedVersion": n }`; IK | FR-026 |
| POST | `WS/exceptions/{id}/snooze` | `exception.transition` | `until`, `reason` | FR-024 |
| POST | `WS/exceptions/{id}/notes` | `note.create` | | FR-017 |
| POST | `WS/exceptions/bulk` | `exception.bulk` | ≤ 100 IDs; per-item result envelope; IK | FR-028 |

### 3.6 Returns (`returns`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET | `WS/returns` | `return.read` | filters: status, outsideWindow, from/to | FR-029 |
| POST | `WS/orders/{orderId}/returns` | `return.create` | items `[{orderItemId, quantity, reasonCode}]`; IK; 422 `QUANTITY_CAP_EXCEEDED` | FR-029, FR-030 |
| GET | `WS/returns/{id}` | `return.read` | | FR-029 |
| POST | `WS/returns/{id}/transitions` | per target (§6.4) | approve/reject/cancel/reopen/in-transit; V; IK | FR-031, FR-035 |
| POST | `WS/returns/{id}/receipt` | `return.receive_inspect` | per-item received qty; V; IK | FR-033 |
| POST | `WS/returns/{id}/inspection` | `return.receive_inspect` | per-item condition; V; IK | FR-033 |
| POST | `WS/returns/{id}/resolution` | `return.resolution.record` | type + amounts; 422 `REFUND_CAP_EXCEEDED`; response includes `"moneyMoved": false`; V; IK | FR-034 |
| POST | `WS/returns/{id}/notes` | `note.create` | IK | FR-017 |
| GET/PUT | `WS/return-policy` | read: member; write: `workspace.settings.manage` | | FR-036 |

#### 3.6.1 M4 as built (2026-11-11): returns, exchanges and refund decisions

Status: **IMPLEMENTED LOCALLY** (`feature/m4-returns`), not deployed. [`docs/api/openapi.json`](api/openapi.json) has **71 paths and 81 operations** (M3: 61 / 70); the route inventory in `access.int.test.ts` lists the 11 new operations with their role matrix. Every write takes `Idempotency-Key`; every command on a return takes `expectedVersion` (409 `VERSION_CONFLICT`). A resolution is a decision record only (DR-007): no order, refund or payment is created, and every resolution in a response has `moneyMoved: false`.

| Method | Path | Permission | Notes | Decision |
|---|---|---|---|---|
| GET | `WS/return-policy` | `return.read` | `{ windowDays, requireInspection, isDefault, version, updatedAt, canEdit }`; defaults 14 days and inspection required until the OWNER saves (`version: 0`) | FR-036, P-9 |
| PUT | `WS/return-policy` | `workspace.settings.manage` (OWNER) | `{ windowDays 0–365, requireInspection, expectedVersion }`; `expectedVersion: 0` replaces the defaults | FR-036 |
| GET | `WS/orders/{orderId}/returnable` | `return.create` | Eligibility (`DELIVERED`, `NO_SHIPMENT`, `NOT_DELIVERED`, `SHIPMENT_IN_PROGRESS`, `ORDER_NOT_RETURNABLE`), delivery time, window, `canOverride`, per-item ordered/delivered/reserved/returnable units. Planned contract had no such read; the create screen needs it | DR-050 |
| POST | `WS/orders/{orderId}/returns` | `return.create` | `{ items: [{ orderItemId, quantity, reasonCode, reasonNote? }], deliveryOverrideReason? }`; 201 in `ELIGIBILITY_REVIEW` (R1+R2 in one transaction). 422 `QUANTITY_CAP_EXCEEDED` at `/items/{i}/quantity`, `DUPLICATE_ITEM`, `UNKNOWN_ITEM`, `REQUIRED` (`OTHER` without a note), `NOT_DELIVERED`, `OVERRIDE_NOT_NEEDED`; override without OWNER/OPS → 403; draft, cancelled or closed order → 409 `ILLEGAL_TRANSITION` | FR-029, FR-030, DR-050 |
| GET | `WS/returns` | `return.read` | `view=needs_review|in_progress|received|resolution|closed|all` with `counts` per view; filters `status` (list), `outsideWindow`, `orderId`, `q` (`RT-1001` = return number only; bare digits = return or order number), `from`/`to`; `limit` 1–100; keyset cursor | SCR-11 |
| GET | `WS/returns/{id}` | `return.read` | Items with requested/approved/received/condition, refund caps, current and earlier resolutions, history, notes, `allowedActions` for this caller, `linkableShipments` | — |
| POST | `WS/returns/{id}/transitions` | route gate `return.cancel`; each action checked under the row lock | `{ action: APPROVE|REJECT|CANCEL|REOPEN|LINK_SHIPMENT|CLOSE|REOPEN_RESOLUTION, reason?, rejectionReasonCode?, shipmentId?, expectedVersion }`. Reason required for CANCEL, REOPEN, REOPEN_RESOLUTION and REJECT with code `OTHER`. A caller whose role cannot run the action → 403; an action not legal in this state → 409 `ILLEGAL_TRANSITION`. LINK_SHIPMENT refuses a delivered outbound shipment or one linked to another active return (422 `SHIPMENT_NOT_LINKABLE`) | FR-031, FR-032, FR-035 |
| POST | `WS/returns/{id}/receipt` | `return.receive_inspect` | Every item exactly once (`ITEMS_INCOMPLETE`); 0 ≤ received ≤ approved (`RECEIVED_ABOVE_APPROVED`); `receiptMethod` is `SHIPMENT` when a return shipment is linked, else `DROP_OFF` | FR-033 |
| POST | `WS/returns/{id}/inspection` | `return.receive_inspect` | One condition per item; `MISSING` only when fewer units arrived than approved, and required when none arrived (`INVALID_CONDITION`) | FR-033, DR-008 |
| POST | `WS/returns/{id}/resolution` | `return.resolution.record` (OWNER, OPS, FINANCE) | `{ type, refundDecisionMinor?, shippingRefundDecisionMinor?, instructionText?, expectedVersion }`. Refund amounts only for `REFUND_DECISION` (sum > 0); text required for exchange and store credit. 422 `REFUND_CAP_EXCEEDED` at the amount's pointer. A new decision supersedes the previous revision (kept, append-only). Policy with inspection required → 409 before inspection | FR-034, DR-007 |
| POST | `WS/returns/{id}/notes` | `note.create` (FINANCE and VIEWER refused) | 201; no version change | FR-017 |

Changes to earlier endpoints: the order timeline includes `RETURN` entries; order `capabilities.canCreateReturn`; exception detail has `return: { id, returnNumber } | null` for `RETURN_OVERDUE`; manual order close (O13) → 409 while a return is not `CLOSED`, `REJECTED` or `CANCELLED`. Outbox events written: `return.created`, `return.approved`, `return.rejected`, `return.cancelled`, `return.reopened`, `return.shipment_linked`, `return.in_transit`, `return.received`, `return.inspected`, `return.resolution_recorded` (amounts, currency, payment method, `moneyMoved: false`), `return.closed`. No consumer creates COD adjustments yet (M5).

### 3.7 COD (`cod`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET/POST | `WS/carrier-accounts/{id}/fee-agreements` | read `cod.read`; write `cod.fee_agreement.manage` | new version only; IK | FR-038 |
| POST | `WS/cod/statements` | `cod.statement.import` | multipart + carrierAccountId + mappingProfile; optional `correctsStatementId`; IK | FR-037 |
| POST | `WS/cod/statements/{id}/preview` | `cod.statement.import` | diagnostics, header vs Σ lines | FR-037 |
| POST | `WS/cod/statements/{id}/commit` | `cod.statement.import` | IK; creates lines; triggers matching run | FR-037 |
| GET | `WS/cod/statements` | `cod.read` | filters: reviewStatus, carrier, from/to | FR-039 |
| GET | `WS/cod/statements/{id}` | `cod.read` | totals by matching status, settlement summary | FR-039 |
| GET | `WS/cod/statements/{id}/lines` | `cod.read` | filter by matchingStatus, reasonCode | FR-039 |
| POST | `WS/cod/statements/{id}/runs` | `cod.match.manage` | re-run matching (DRAFT only); IK | FR-039 |
| POST | `WS/cod/lines/{lineId}/decision` | `cod.match.manage` | `MATCH` (with shipmentId, amount), `UNMATCH`, `REJECT`, `ACCEPT_DISCREPANCY`, `MARK_FINAL_SETTLEMENT`; reason required; V; IK; 409 `OVER_ALLOCATION` | FR-041 |
| POST | `WS/cod/adjustments` | `cod.adjustment.create` | signed amount, reason, original line; IK | FR-042 |
| POST | `WS/cod/adjustments/{id}/review` | submit/return: `cod.batch.submit`; approve: `cod.batch.approve` (approver ≠ creator); finalize: `cod.batch.finalize` | same body and errors as statement review; IK | FR-042 |
| POST | `WS/cod/statements/{id}/review` | submit/return: `cod.batch.submit`; approve: `cod.batch.approve`; finalize: `cod.batch.finalize` | `{ "action": "SUBMIT"|"RETURN"|"APPROVE"|"FINALIZE", "comment": "…", "expectedVersion": n }`; 403 `SEPARATION_OF_DUTIES`; 401 `MFA_REQUIRED` when policy on; IK | FR-043 |
| GET | `WS/shipments/{id}/settlement` | `cod.read` | expected, allocated, status, allocations | FR-040 |

**As built in M5** (DR-052; the generated [openapi.json](api/openapi.json) is authoritative — 20 COD operations, 101 in total):

| Planned above | As built | Why |
|---|---|---|
| Upload/preview/commit under `WS/cod/statements…` (multipart, mapping profile) | `WS/cod/statement-imports[/{importId}[/preview\|/rows\|/commit\|/discard]]`, raw `text/csv` body with `?carrierAccountId=&fileName=[&correctsStatementId=]`, 5 MB, same wizard shape as order and status imports. Preview body `{ encoding, delimiter, decimalStyle: DOT\|COMMA, mapping, statementRef?, statementDate?, headerTotalMinor?, expectedVersion }`; no mapping profiles. Commit is whole-file only: any invalid row → 422 `IMPORT_HAS_PROBLEMS`; the same file a second time → 409 `DUPLICATE`. The statement exists only after commit | One import model across M2–M5; a statement is never half-created |
| — | `GET WS/cod/statements/{id}/review-events` (append-only trail), `GET WS/cod/statements/{id}/export` (synchronous formula-safe CSV, T-063), `GET WS/cod/adjustments?status=&shipmentId=` | FR-043 history, FR-044 export, SCR-15 list |
| Line decision actions | Also `DISPUTE` / `UNDISPUTE` (any review status, F-29); `MATCH` takes an optional partial `amountMinor`; a shipment of another carrier → 422 `SHIPMENT_NOT_OF_CARRIER`; lines with an unknown expectation accept only `REJECT` or `MATCH` after the cause is fixed | DR-052 e |
| Review route permissions | Route gate `cod.read`; the action's own permission (`cod.batch.submit`, `cod.batch.approve`, `cod.batch.finalize`) is checked in the service. Adjustments add `DISCARD` (DRAFT only). Approver ≠ importer of a statement (submitting does not block approving); approver ≠ creator of an adjustment, or ≠ its submitter when the system created it (refund proposals, DR-052 h) → 403 `SEPARATION_OF_DUTIES` | DR-006 |
| `cod.read` for OPERATIONS_MANAGER (`S`) | Shipment settlement only; statements, lines, review events, export, fee agreements and adjustments → 403. Listed in the reviewed scope-refusal table of the T-033 matrix test | docs/02 §5 |
| Fee agreement errors | A version starting on an existing date → 422 `DATE_TAKEN`; one starting on or before a date covered by a finalized statement → 422 `COVERS_FINALIZED_PERIOD`; `basedOnVersion` stale → 409 `VERSION_CONFLICT` | DR-052 b |
| 401 `MFA_REQUIRED` on approval | Built (M7 slice 4) when the workspace policy is on | DR-009, DR-055 D-2 |

New problem codes: `SEPARATION_OF_DUTIES` (403) and `OVER_ALLOCATION` (409). Outbox events written: `cod.statement.committed`, `cod.run.completed`, `cod.line.decided`, `cod.batch.submitted`/`returned`/`approved`/`finalized`/`corrected`, `cod.adjustment.created` and `cod.adjustment.<new status>` on each review step (`in_review`, `draft` after a return, `approved`, `finalized`, `discarded`). Consumers: exception rules (`COD_DISCREPANCY`, `COD_NOT_REMITTED`) and `cod.refund_proposals` (on `return.resolution_recorded`).

### 3.8 Integrations and jobs (`integrations`, `jobs`)

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| POST | `WS/integrations/woocommerce` | `integration.manage` | storeUrl + secrets; SSRF validation; test call; IK | FR-045 |
| GET | `WS/integrations` | `integration.health.read` | never returns secrets | FR-049 |
| PUT | `WS/integrations/{id}/secrets` | `integration.manage` | rotation; audited | FR-045 |
| POST | `WS/integrations/{id}/sync` | `integration.manage` | enqueue backfill; IK | FR-047 |
| POST | `WS/integrations/{id}/disable` | `integration.manage` | | FR-045 |
| POST | `/api/v1/webhooks/woocommerce/{integrationPublicId}` | signature only | raw body; see [08 §3](08_INTEGRATIONS.md#3-webhook-ingestion-sequence) | FR-046 |
| GET | `WS/jobs` | `jobs.read` | filters: status (`FAILED`,`DEAD`,`QUARANTINED`), type, from/to, q | FR-048 |
| GET | `WS/jobs/{id}` | `jobs.read` | sanitized error | FR-048 |
| POST | `WS/jobs/{id}/retry` | `jobs.retry` | IK | FR-048 |
| POST | `WS/jobs/{id}/discard` | `jobs.discard` | reason; IK | FR-048 |

**As built in M6** (DR-054; the generated [openapi.json](api/openapi.json) is authoritative — 12 new operations, **113 in total, 101 paths**; the route inventory in `access.int.test.ts` lists all 113):

| Planned above | As built | Why |
|---|---|---|
| — | `GET WS/integrations/{id}` (one connection with health) and `GET WS/integrations/{id}/inbox?status=&limit=&cursor=` (`integration.health.read`); inbox rows never include payloads | FR-049; payloads hold customer contact details |
| Connect: SSRF validation, test call | Body `{ name, storeUrl, consumerKey, consumerSecret, webhookSecret }` (keys `ck_`/`cs_` + 20–64 alphanumerics, webhook secret ≥ 24 characters). Failures are 422 field errors: SSRF codes (`URL_NOT_HTTPS`, `URL_IP_LITERAL`, `ADDRESS_NOT_PUBLIC`, …), `NOT_WOOCOMMERCE`, `STORE_UNREACHABLE` on `/storeUrl`; `CREDENTIALS_REJECTED` on `/consumerKey`. Same store URL again → 409 `DUPLICATE`. No `INTEGRATION_ENCRYPTION_KEY` → 503 `UNAVAILABLE` before anything else. The response carries `webhookUrl` (random `public_id`) and never a secret | SEC-017, SEC-018 |
| Rotation | `PUT WS/integrations/{id}/secrets` `{ expectedVersion, consumerKey?, consumerSecret?, webhookSecret? }` (keys as a pair; at least one change); new keys are tested first; the previous webhook secret verifies for 24 h. No `Idempotency-Key` (a repeated PUT is guarded by `expectedVersion`) | SEC-016 |
| Disable | `{ expectedVersion }`, IK; terminal in this version (no re-enable, and the unique store URL blocks reconnecting) | DR-054 |
| Webhook | 200 `{ data: { status: ACCEPTED \| DUPLICATE \| IGNORED } }`; unsigned ping → `IGNORED`, not stored (INT-WOO-V01); missing or bad signature → 401 `UNAUTHENTICATED`; not JSON → 415 `UNSUPPORTED_MEDIA_TYPE`; bad JSON → 400; > 1 MB → 413; unknown or disabled connection → 404 | docs/08 §3.1 |
| Jobs filters `FAILED, DEAD, QUARANTINED` | `status` = `RETRYING` (queued again after a failure), `DEAD`, `QUARANTINED`, `DISCARDED`; no status = everything that needs attention (`DEAD`, `QUARANTINED`, `RETRYING`). `q` matches a job ID exactly or the error text; signed cursor bound to the filters (400 `CURSOR_FILTER_MISMATCH`). Detail adds `references` (IDs found in the payload) and `canRetry` / `canDiscard` | FR-048 |
| Retry / discard | Only from `DEAD` or `QUARANTINED`; anything else, or losing a race to another operator → 409 `ILLEGAL_TRANSITION` with the current status. Discard reason 3–500 characters. Both audited (`job.retried`, `job.discarded`) | FR-048 |

Audit actions added: `integration.connected`, `integration.secrets_rotated`, `integration.disabled`, `integration.sync_requested`, `integration.credential_error`, `job.retried`, `job.discarded` (summaries never contain secrets).


### 3.9 Reporting, exports, data rights, health

#### 3.3.3 M3 as built (2026-11-10): shipments, carrier statuses, exceptions, SLA

Status: **IMPLEMENTED LOCALLY** (`feature/m3-shipments-exceptions`), not deployed. [`docs/api/openapi.json`](api/openapi.json) has **61 paths and 70 operations**; `npm run openapi:check` fails on drift. The route-and-permission inventory is pinned by `apps/api/test/integration/access.int.test.ts`, so an endpoint cannot be added without updating that list. Every write takes `Idempotency-Key` and, where it changes a versioned row, `expectedVersion` (409 `VERSION_CONFLICT` with the current version).

| Method | Path | Permission | Notes | Decision |
|---|---|---|---|---|
| GET | `WS/carrier-accounts` | `order.read` | Planned as settings-only; readable by every role that sees orders, because the order and shipment filters need carrier names | M3_PROGRESS deviation |
| POST | `WS/carrier-accounts` | `shipment.manage` | `{ displayName, carrierCode, adapterMode: CSV|SIMULATED }`; no `LIVE` mode (DB check) | DR-010 |
| GET | `WS/carrier-accounts/{id}/status-mappings` | `status_mapping.manage` | Latest version plus the unmapped raw codes seen | DR-038 |
| POST | `WS/carrier-accounts/{id}/status-mappings/versions` | `status_mapping.manage` | Creates the next version (rows are never edited); stale `expectedVersion` → 409 | DR-038 |
| POST | `WS/carrier-accounts/{id}/re-evaluate-unmapped` | `status_mapping.manage` | Queues a re-evaluation job for UNMAPPED events (T-066); 202 | DR-038 |
| GET | `WS/shipments` | `order.read` | Filters `status` (list), `carrierAccountId`, `orderId`, `stuck`, `q` (tracking number), `from`/`to`; `limit` 1–100 (default 50); keyset cursor bound to filters | — |
| POST | `WS/orders/{orderId}/shipments` | `shipment.manage` | Order must allow fulfilment (O9–O11 guards); duplicate active tracking per carrier → 409 | — |
| GET | `WS/shipments/{id}`, `WS/shipments/{id}/events` | `order.read` | Detail includes `allowedTransitions`; events newest first with `applied`/`notAppliedReason` | — |
| POST | `WS/shipments/{id}/transitions` | `shipment.manage` | Manual `CANCELLED` / `LOST` etc. with required reason; O8 order cascade in the same transaction | — |
| POST/GET | `WS/shipment-event-imports[/{batchId}[/preview|/rows|/commit|/discard]]` | `shipment.import_events` | Same wizard shape as order imports (raw `text/csv` body, 5 MB). Committing the same file a second time → 409 `DUPLICATE` (upload and preview still succeed); a different file whose rows are all already imported → 422 `NOTHING_TO_IMPORT`. The file is read by the carrier account's adapter (FR-050): a SIMULATED carrier has a fixed, invented layout, and a mapping that points a field at another column → 422 with code `LAYOUT_MISMATCH` at `/mapping/<field>`. Events are applied by the FR-021 algorithm | DR-010, FR-019, FR-021, FR-050 |
| GET | `WS/exceptions` | `exception.read` | `view=mine|unassigned|breached|all|snoozed`, filters `type`, `category`, `severity`, `carrierAccountId`, `assigneeUserId`, `orderId`, `shipmentId`; `limit` 1–100 (default 50); response adds `counts` per view and `asOf`. Order: breached first, severity, SLA due, created, id. FINANCE sees COD only (`categoriesVisibleTo`). Cursor bound to view and filters → 400 `CURSOR_FILTER_MISMATCH` | DR-040 |
| POST | `WS/exceptions` | `exception.create` | Manual issues (e.g. "customer unreachable", "address issue") are `MANUAL` type, not new rule types | M3 prompt |
| GET | `WS/exceptions/{id}` | `exception.read` | Includes `allowedCommands` for this caller and state, actions history, assignable members | — |
| POST | `WS/exceptions/{id}/assign`, `/unassign` | `exception.assign` | Claim = assign to self. A second concurrent claim → 409 `ALREADY_CLAIMED` (T-070) | DR-041 |
| POST | `WS/exceptions/{id}/transitions` | `exception.transition` | Body `{ to: IN_PROGRESS|WAITING_EXTERNAL|RESOLVED|CLOSED|OPEN, resolutionCode?, note?, followUpAt?, expectedVersion }`. `RESOLVED` needs a resolution code and note (`OTHER` ≥ 20 characters); `WAITING_EXTERNAL` needs a follow-up time; `OPEN` from `RESOLVED` is reopen (30-day window). Illegal → 409 `ILLEGAL_TRANSITION` with allowed commands | DR-037 |
| POST | `WS/exceptions/{id}/snooze`, `/escalate`, `/notes` | `exception.transition` / `note.create` | Snooze ≤ 14 days (`until: null` ends it), SLA keeps running; escalate raises severity only | DR-037 |
| POST | `WS/exceptions/bulk` | `exception.bulk` (OWNER, OPS) | `action` in `assign|unassign|snooze|unsnooze|start|resolve|close`, 1–100 items each with `expectedVersion`; > 100 → 422. Response is per item (`ok`, or `code` + `detail`: `VERSION_CONFLICT`, `DUPLICATE`, `NOT_FOUND`, `ILLEGAL_TRANSITION`…) — never all-or-nothing | DR-041 |
| GET/PUT | `WS/business-calendar` | read `workspace.read`; write `workspace.settings.manage` (OWNER) | Hours per weekday (Friday closed by default), holidays, `stuckAfterBusinessDays`; PUT needs `expectedVersion` | DR-020 |
| GET/PUT | `WS/sla-policies` | read `workspace.read`; write `workspace.settings.manage` | Hours per severity S1–S4. Planned read was OWNER/OPS; every member can read it because SLA due times are shown to every role | DR-020 |

Changes to M2 endpoints: `GET WS/orders` now accepts `hasOpenException` and `carrierAccountId` (no longer 422 `UNKNOWN_FIELD`); the order timeline includes `SHIPMENT` and `EXCEPTION` entries; SUPPORT_AGENT may reveal contact details only for an order linked to an exception assigned to them (D6).

| Method | Path | Permission | Notes | FR |
|---|---|---|---|---|
| GET | `WS/overview/kpis` | `report.read` | **As built in M7 (D-1, replaces the planned `WS/reports/kpis?window=&from=`):** `?period=current|previous` (default `current`; anything else → 422). Returns `timezone`, `weekStartsOn: SAT`, `asOf`, `demoData` and `kpis[]`, each `{ id, status: OK|INSUFFICIENT_DATA|RESTRICTED, reason: NO_DATA|NON_EGP_LINES|MISSING_EXPECTED_AMOUNT|null, window: { kind: WEEK|MONTH|LIVE, start, end (exclusive) }, value }`; `value` is `RATIO` (numerator, denominator), `MEDIAN_DURATION` (whole seconds, sample size) or `AMOUNT` (EGP minor units as text). Windows are local midnights in the workspace zone (Sat–Fri week, calendar month); KPI-03 is a live snapshot. Role scope: FINANCE gets KPI-04…06 only; VIEWER gets KPI-05 as `RESTRICTED`; SUPPORT_AGENT 403. All KPIs read one REPEATABLE READ snapshot | FR-051 |
| GET | `WS/orders/export`, `WS/exceptions/export`, `WS/returns/export` | `export.create`; FINANCE refused by scope (its `S` is COD statement exports only) | **As built in M7 slice 7 (D-6), replacing the planned async `POST WS/exports` job and its download route.** Synchronous `text/csv` download (`no-store`, `nosniff`, `Content-Disposition: attachment; filename=<kind>-<UTC date>.csv`), UTF-8 BOM, CRLF, formula-safe cells (T-063: a cell starting with `= + - @`, TAB, CR or their full-width forms gets a leading apostrophe, so a full phone `+20…` reads `'+20…`). Query = the screen's list filters without `limit`, `cursor`, `includeCount` (strict: those → 422 `UNKNOWN_FIELD`); same sort, view and role scope as the list. At most 5,000 rows, else 422 `EXPORT_TOO_LARGE`. Orders only: `includeContact=true` adds the full phone and the order's street line (roles that may reveal: OWNER, OPERATIONS_MANAGER); default columns are masked as on screen (masked phone, city, governorate); anonymized customers export blank contact cells. Exceptions and returns carry no contact columns (returns: the customer's name, as on screen). Times are UTC ISO (`…Z`), amounts exact decimal text with a `currency` column. Each export writes one `export.created` audit row (`security`) with `kind`, `rows`, `includeContact` and the filter *names*. Per-user rate limit `RATE_LIMIT_EXPORT_PER_15_MIN` (default 20, in memory per process like the reveal limit) | FR-052 |
| POST | `WS/customers/{id}/reveal?orderId=` (M7 slice 6, D-5) | `customer.pii.reveal` | Optional `orderId` (UUID, else 422): the order must belong to this customer (else 404) and its own delivery address is revealed; without it, the customer's current address. Audit summary carries `orderId`. The order DTO's `customer.addressFromOrder` says which address is shown masked | FR-016 |
| POST | `WS/customers/{id}/anonymize` | `data_subject.request.execute` | IK; body `{ confirm: "ANONYMIZE" }`; step-up `policy`; `no-store`. → `{ customerId, anonymizedAt, alreadyAnonymized, orders, inboxRedacted, inboxPending, importRowsCleared }`. A repeat answers `alreadyAnonymized: true` and changes nothing. Order DTO capability `canAnonymizeCustomer` (M7) | FR-054 |
| GET | `/health/live`, `/health/ready` | public | no version/secret details | NFR-008 |
| GET | `/meta` (M8) | public | `{ data: { demoMode: boolean } }`; the web app shows the demo banner from it (sign-in page and app shell). Nothing else is exposed | FR-053 |

**Demo mode (M8, FR-053, SEC-028, DR-058).** With `DEMO_MODE=true` the routes listed in `apps/api/src/modules/demo/demo.ts` (`DEMO_BLOCKED_ROUTES`: sign-up, mail-based account flows, MFA changes, session revocation, new workspace, workspace settings, member and invitation changes, WooCommerce connect/secrets/sync/disable, customer anonymisation) answer 403 `DEMO_RESTRICTED` before authentication, validation or idempotency run, so nothing changes and nothing is sent. Every other route works as documented. The API and the worker refuse to start when any workspace has `is_demo = false`.

## 4. Internal async event contracts (outbox)

Envelope (all events):
```json
{
  "eventId": "uuid",
  "eventType": "shipment.status_changed",
  "eventVersion": 1,
  "workspaceId": "uuid",
  "aggregateType": "shipment",
  "aggregateId": "uuid",
  "aggregateVersion": 7,
  "occurredAt": "2026-11-08T10:15:00Z",
  "causationId": "inbox or command id",
  "requestId": "uuid or null",
  "payload": { }
}
```

| Event type | Producer | Payload (summary) | Consumers |
|---|---|---|---|
| `order.created` / `order.ingested` / `order.confirmed` / `order.processing` / `order.held` / `order.resumed` / `order.cancel_requested` / `order.cancel_withdrawn` / `order.cancelled` / `order.fulfilled` / `order.closed` | orders | `from`, `to`, `reason`, `source` | exception rules, reporting |
| `order.revision_received` | orders | revision no, changed fields | exception rules (`STOREFRONT_CONFLICT`) |
| `shipment.created` / `shipment.status_changed` / `shipment.cancelled` | shipments | `from`, `to`, `eventId`, `applied` | orders (O12/O13 via command), returns (R5), exception rules, cod (re-evaluate) |
| `shipment.event_not_applied` | shipments | reason (`UNMAPPED`,`OUT_OF_ORDER`,`ILLEGAL_TRANSITION`) | exception rules |
| `exception.opened` / `assigned` / `started` / `waiting` / `resumed` / `resolved` / `closed` / `reopened` | exception-center | type, severity, assignee, sla_due_at | reporting |
| `return.requested` / `validated` / `approved` / `rejected` / `in_transit` / `received` / `inspected` / `resolution_recorded` / `closed` / `cancelled` / `reopened` | returns | items summary, resolution type | cod (adjustment proposal), exception rules, reporting |
| `cod.statement.committed` / `cod.run.completed` / `cod.line.decided` / `cod.batch.submitted` / `returned` / `approved` / `finalized` / `corrected` / `cod.adjustment.created` | cod | totals, counts per status | exception rules, reporting |
| `integration.webhook.received` / `integration.sync.completed` / `integration.failure_threshold` | integrations | counts only | exception rules (`SYNC_FAILURE`) |
| **As built in M6:** `order.ingested` and the usual `order.<transition>` events from storefront orders; `order.storefront_conflict`, `integration.unmapped_status`, `integration.sync_failed`. The three planned `integration.*` events above were not built (health is read from the integration row) | orders, integrations | reason, order or integration ID | exception rules (`STOREFRONT_CONFLICT`, `UNMAPPED_STATUS`, `SYNC_FAILURE`) |

Event schemas are versioned (`eventVersion`); consumers must ignore unknown fields and reject unknown major versions to quarantine.

**As built in M3:** one consumer, `exception-rules`, subscribed to `shipment.status_changed`, `shipment.event_applied`, `shipment.event_not_applied`, `status_mapping.reevaluated`, `order.cancel_requested`, `order.cancelled`, `order.cancel_withdrawn`, `member.removed` and `member.role_changed`. The worker relays each event to one `outbox.deliver` job per consumer (idempotency key `${consumer}:${eventId}`); `processed_events` makes a repeated delivery a no-op. Reporting and the other consumers listed above do not exist yet.
