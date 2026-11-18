# 02 — Requirements, State Machines and Domain Semantics

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — every requirement is PLANNED; nothing is implemented |
| Date | 2026-11-08 |
| Inputs | [01_PRODUCT_PRD.md](01_PRODUCT_PRD.md), [CLAUDE.md](../CLAUDE.md) §5–§8, [reference/09](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md) §B–§E |
| Downstream | [03](03_USER_STORIES.md), [06](06_DATABASE_ERD.md), [07](07_API_CONTRACTS.md), [10](10_TEST_STRATEGY.md), [REQUIREMENTS_TRACEABILITY.csv](REQUIREMENTS_TRACEABILITY.csv) |

Priorities: **P0** = MVP blocker, **P1** = MVP but may slip to the end of its milestone with owner approval, **P2** = later release.

---

## 1. Roles (canonical enum)

`OWNER`, `OPERATIONS_MANAGER`, `SUPPORT_AGENT`, `FINANCE`, `VIEWER`. One role per membership per workspace. A user can belong to several workspaces with different roles. There is **no** platform super-admin role inside the product API (operator access to infrastructure is out of band and audited — [09](09_SECURITY_THREAT_MODEL.md) SEC-030).

## 2. Release scope table (MVP / V1.1 / V2)

| Capability | Release | Milestone | Priority | Depends on | Primary roles | Acceptance test (summary) | Reason |
|---|---|---|---|---|---|---|---|
| Auth, sessions, workspace, invitations, RBAC, audit | MVP | M1 | P0 | — | OWNER | T-033…T-037, T-039…T-041, T-043, T-075…T-078 pass on real PostgreSQL / in CI | Everything else depends on tenancy |
| Design system tokens + app shell | MVP | M1 | P0 | DR-002, DR-003 | all | T-053, T-060 on the shell; T-054…T-059 as each screen ships | CLAUDE.md §9 |
| Manual + CSV order ingestion, list, detail, timeline | MVP | M2 | P0 | M1 | OPERATIONS_MANAGER | T-038, T-061…T-064 | Data entry path without integrations |
| Shipments + carrier status CSV + mapping | MVP | M3 | P0 | M2 | OPERATIONS_MANAGER | T-065…T-068, T-023 (CSV path) | Carrier-neutral events |
| Exception detection + Action Center + SLA | MVP | M3 | P0 | shipments | OPERATIONS_MANAGER, SUPPORT_AGENT | T-069…T-071 | Core value proposition |
| Returns/exchanges lifecycle (refund **decision** only) | MVP | M4 | P0 | M2 | OPERATIONS_MANAGER | T-045…T-052 | CLAUDE.md §8 |
| COD statement import, matching, review, approval | MVP | M5 | P0 | M3 | FINANCE | T-001…T-020 | Money correctness |
| WooCommerce webhooks + backfill + retry worker + failed-job console | MVP | M6 | P0 | M2, jobs | OWNER | T-021…T-032 | First live integration |
| MFA (TOTP) for OWNER and FINANCE | MVP | M7 | P1 (P0 before real pilot) | M1 | OWNER, FINANCE | T-044 | DR-009 |
| Fictional demo, reset, banner | MVP | M8 | P0 for demo | all | — | T-072 | CLAUDE.md §10 |
| Bosta adapter (live) | V1.1 | — | P1 | authorized access, RS-01 | OWNER | Template E sandbox pass | Unknown provider access (H-08) |
| Additional courier CSV mapping profiles | V1.1 | — | P1 | RS-05 | FINANCE | profile fixtures pass | Statement variability |
| Arabic UI translation (strings) | V1.1 | — | P1 | NFR-007 foundation | all | RTL screenshot suite | English-first (ADR-0008) |
| Attachments (return photos) with malware scanning | V1.1 | — | P2 | DR-008, storage | SUPPORT_AGENT | upload threat tests | CLAUDE.md §8 |
| Customer-facing return portal | V2 | — | P2 | auth for customers | — | — | Expands trust boundary |
| Shopify integration | V2 | — | P2 | DR-011 | OWNER | — | CLAUDE.md §3 |
| Multi-currency | V2 | — | P2 | DR-004 | FINANCE | — | No FX in MVP |
| Configurable role permissions | V2 | — | P2 | — | OWNER | — | Fixed matrix in MVP |

## 3. Functional requirements

Acceptance conditions are written so a test can fail. "Audited" means an `audit_events` row with actor, workspace, action, target, request ID, before/after summary (no secrets, PII redacted) — FR-008.

### 3.1 Identity and workspaces (M1)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-001 | Users sign in with email + password; a server-side session is created | P0 | all | Valid creds → `Set-Cookie` with `HttpOnly; Secure; SameSite=Lax`; invalid creds → generic 401 with no user-enumeration difference in body or timing beyond tolerance (T-036); lockout/backoff after repeated failures (SEC-003) | US-001 |
| FR-002 | Users sign out; owners and the user can revoke sessions | P0 | all | Sign-out deletes the server session; reused cookie → 401; "sign out all devices" revokes all user sessions; audited | US-002 |
| FR-003 | Password reset via single-use, time-limited token | P0 | all | Token ≥ 128-bit random, stored hashed, expires ≤ 30 min, single use; response identical whether email exists; all sessions revoked on reset; audited | US-003 |
| FR-004 | A signed-up user creates a workspace and becomes its `OWNER` | P0 | OWNER | Workspace has name, timezone (default `Africa/Cairo`), currency `EGP`; creator membership = OWNER; audited | US-004 |
| FR-005 | Owner invites a member by email with a role; invitation expires | P0 | OWNER | Invitation token single-use, expires in 7 days (DR-019); accepting binds membership to that workspace only and requires the signed-in account's **verified email to equal the invited email** (case-insensitive), otherwise 410 `INVITATION_INVALID` with a neutral message (DR-024); re-inviting revokes previous token; audited | US-005 |
| FR-006 | Owner changes a member's role or removes them | P0 | OWNER | Change takes effect on the next request and on a mutation already in flight (re-checked in its transaction); removed member gets 404 on workspace resources while their sessions and other memberships stay valid (DR-027); last OWNER cannot be removed or demoted (409); audited | US-006 |
| FR-007 | Every API request authorizes user → membership → workspace → resource → action | P0 | all | `workspace_id` from the client is never trusted without membership match; cross-tenant resource IDs return 404 (not 403) to avoid enumeration; permission matrix §5 enforced and covered by an automated negative matrix (T-033) | US-007 |
| FR-008 | Security-relevant and business-state changes are written to an append-only audit log; OWNER can view and filter it | P0 | OWNER (+ scoped views) | Audit rows cannot be updated or deleted by the application DB role (trigger/privilege test T-041); filter by actor, action, target, date; export is formula-safe | US-008 |
| FR-009 | Owner configures workspace settings: name, timezone, business hours, holidays, SLA policy per exception type | P0 | OWNER | Timezone must be a valid IANA zone; SLA hours > 0; changes apply to newly computed due dates only (existing due dates unchanged, documented); audited | US-009 |
| FR-010 | TOTP MFA for privileged roles | P1 (P0 before real pilot) | OWNER, FINANCE | Enrolment with recovery codes (stored hashed); when policy enabled, OWNER/FINANCE cannot perform privileged actions without MFA-verified session; audited. **As built (M7 slice 4, DR-055 D-2):** any user may enrol (password re-check → key → code); 10 single-use recovery codes; sign-in asks for a code when enrolled; workspace policy `requireMfa` (off by default, OWNER sets it, changing it always needs a code) makes OWNER and FINANCE verify at most every 15 minutes before: statement APPROVE/FINALIZE, adjustment create/APPROVE/FINALIZE, member role change/removal, invitations, store connect/secrets/disable | US-010 |

### 3.2 Customers and orders (M2)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-011 | Create a manual order (customer, items, amounts, payment method COD/PREPAID) in `DRAFT`, then confirm | P0 | OWNER, OPERATIONS_MANAGER | Items qty ≥ 1 integer; unit price ≥ 0 minor units; `cod_amount_due_minor` explicit (not derived silently); currency `EGP`; `Idempotency-Key` required; audited | US-011 |
| FR-012 | Import orders from CSV with upload → mapping → preview → commit | P0 | OWNER, OPERATIONS_MANAGER | Max 5 MB and 5,000 rows (NFR-003, configurable); UTF-8 / UTF-8-BOM / Windows-1256 detection with explicit user confirmation; per-row diagnostics; duplicates within file and against existing `(workspace, source, external_id)` reported, never silently merged; commit is all-or-nothing **or** "valid rows only" — user chooses explicitly; import batch ID recorded | US-012 |
| FR-013 | Order list with filters (status, date range, payment method, has open exception, carrier), search (order number, tracking number, masked phone suffix), stable cursor pagination and sort | P0 | all (scoped) | Page size ≤ 100; sort keys whitelisted; same query twice returns the same order; no offset pagination | US-013 |
| FR-014 | Order detail with unified timeline: order status history, shipment events, exception actions, return events, COD allocations, notes | P0 | all (scoped) | Timeline entries ordered by `occurred_at` then sequence; each entry shows source (STOREFRONT / CARRIER / ORDERBRIDGE / USER) and actor; FINANCE sees money entries; VIEWER sees masked PII | US-014 |
| FR-015 | Order commercial status changes follow the Order state machine (§6.1) | P0 | OWNER, OPERATIONS_MANAGER, SYSTEM | Illegal transitions → 409 `ILLEGAL_TRANSITION`; optimistic `version` required → 409 `VERSION_CONFLICT` on stale; history row + audit + outbox event in one transaction | US-015 |
| FR-016 | Customer records are workspace-scoped; phone/address masked by default; reveal is permissioned and audited | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT | Phone normalized to E.164 when parseable (raw kept); default display `+20 1•• ••• •123`; reveal returns full value once per request and writes audit `customer.pii.revealed`; no automatic customer merge — "possible duplicate" hint only | US-016 |
| FR-017 | Internal notes on orders, exceptions and returns | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT | Notes are append-only (edit creates a new revision; original kept); max 4,000 chars; rendered as plain text (no HTML) | US-017 |

### 3.3 Shipments and exceptions (M3)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-018 | Create or link a shipment (carrier account, tracking number) to an order; multiple shipments per order allowed | P0 | OWNER, OPERATIONS_MANAGER | Tracking number unique per `(workspace, carrier_account)` among non-cancelled shipments; same tracking number in another carrier account or workspace allowed (T-007) | US-018 |
| FR-019 | Import carrier status events from CSV using a carrier mapping profile | P0 | OWNER, OPERATIONS_MANAGER | Each row becomes an immutable `shipment_events` row (raw status, normalized status, provider timestamp, received timestamp, import batch); re-import of the same file is idempotent (file hash + row fingerprint) | US-019 |
| FR-020 | Versioned provider-status → normalized-status mapping per carrier | P0 | OWNER, OPERATIONS_MANAGER | Unknown provider status → event stored with `normalized_status = UNKNOWN`, no state change, one `UNMAPPED_STATUS` exception per `(carrier, raw_code)` while open; mapping changes are versioned and never rewrite past events | US-020 |
| FR-021 | Duplicate and out-of-order shipment events are handled per §6.2 algorithm | P0 | SYSTEM | Duplicate → no business effect; older event → stored with `applied = false, reason = OUT_OF_ORDER`; conflicting terminal → `ORDERING_CONFLICT` exception | US-019 |
| FR-022 | Rule-based exception detection (types in §6.3) | P0 | SYSTEM | Rules run on shipment/order/return/COD events and on a scheduled sweep; at most one **active** exception per `(workspace, incident_key)` enforced by a partial unique index | US-021 |
| FR-023 | Manual exception creation with type `MANUAL`, linked to an order/shipment/return | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT; FINANCE (category `COD` only) | Title, severity, linked entity required; audited | US-022 |
| FR-024 | Action Center: prioritized queue with filters (mine, unassigned, breached, type, severity, carrier) | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT (FINANCE: COD category) | Deterministic ordering (§6.3.3); counts per tab; keyboard navigable; p95 ≤ 1 s on fixture (NFR-002) | US-023 |
| FR-025 | Assign, reassign, self-claim exceptions | P0 | OWNER, OPERATIONS_MANAGER; SUPPORT_AGENT self-claim of unassigned; FINANCE for category `COD` only (self-claim, or assign to a FINANCE/OWNER member) | Concurrent claims → exactly one succeeds (T-070); assignee must be an active member with a role permitted for that category | US-024 |
| FR-026 | Exception lifecycle per §6.3 with resolution code + note; reopen with reason | P0 | per §6.3 | Resolve without resolution code → 422; reopen after 30 days → 409 (create linked exception instead) | US-025 |
| FR-027 | SLA due time computed in workspace business hours; breach flag and "due soon" (≤ 2 business hours) | P0 | SYSTEM | Calculation uses IANA timezone and business-hours calendar; DST-safe (T-071); recomputation never moves an already-breached exception back to "on time" | US-026 |
| FR-028 | Bulk actions (assign, snooze, change state) on ≤ 100 selected exceptions | P1 | OWNER, OPERATIONS_MANAGER | Per-item result reported (succeeded / failed with reason); no partial silent failure; one audit entry per item | US-027 |

### 3.4 Returns and exchanges (M4)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-029 | Create a return request for selected order items and quantities | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT | Allowed only for order items on a shipment with status `DELIVERED` (or manual override by OPERATIONS_MANAGER with reason); window check against workspace policy produces a flag, not an automatic legal decision | US-028 |
| FR-030 | Returnable quantity cap enforced under concurrency | P0 | SYSTEM | For each order item: Σ quantities of returns in non-released states ≤ delivered quantity; enforced with row lock on the order item **and** a DB check/trigger (T-045, T-046) | US-028 |
| FR-031 | Approve or reject a return with reason | P0 | OWNER, OPERATIONS_MANAGER | Reject requires reason code; audited | US-029 |
| FR-032 | Track return transit: link a return shipment or record drop-off | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT | Linked shipment events move the return to `RETURN_IN_TRANSIT` (SYSTEM) | US-030 |
| FR-033 | Receive and inspect per item: received qty ≤ approved qty; condition `SELLABLE`, `DAMAGED`, `WRONG_ITEM`, `MISSING` | P0 | OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT | Received qty > approved → 422; partial receipt allowed and visible | US-030 |
| FR-034 | Record resolution: `REFUND_DECISION` (amount ≤ refundable cap), `EXCHANGE_INSTRUCTION` (free-text manual fulfilment instruction), `STORE_CREDIT_NOTE`, `NO_ACTION` | P0 | OWNER, OPERATIONS_MANAGER, FINANCE | UI and API label it "decision — no money is moved"; refund decision after COD payout creates a linked COD adjustment proposal (T-010) | US-031 |
| FR-035 | Cancel or reopen a return per §6.4 | P0 | per §6.4 | Cancel releases reserved quantity; reopen re-validates quantity caps | US-032 |
| FR-036 | Workspace return policy: window days, require inspection before resolution (default on) | P1 | OWNER | Policy is merchant-defined; UI text never states legal entitlements | US-033 |

### 3.5 COD settlement and reconciliation (M5)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-037 | Import a carrier COD statement (CSV) with mapping profile, preview, encoding and date parsing, row diagnostics, duplicate detection and explicit commit | P0 | OWNER, FINANCE | File SHA-256 duplicate → warn and block unless "corrected statement" linked to original; line key unique per `(workspace, carrier_account, statement_line_key)`; if no stable key, row hash + reviewer confirmation; amounts parsed exactly (no floats); header total compared to Σ lines | US-034 |
| FR-038 | Fee agreement per carrier account: fee components (fixed, % of COD, failed-delivery fee), effective dates, merchant-borne vs customer-borne | P0 | OWNER, FINANCE | Agreement versions are immutable once used in a finalized batch; no agreement → lines go to `NEEDS_REVIEW` reason `FEE_UNKNOWN` | US-035 |
| FR-039 | Matching run proposes allocations of statement lines to shipments and sets matching status | P0 | SYSTEM, FINANCE | Auto-`MATCHED` only when all strict criteria (§6.5.2) hold; otherwise `NEEDS_REVIEW` with reason codes; each run has a `reconciliation_run_id` | US-036 |
| FR-040 | Settlement status per shipment derived from expected vs allocated amounts | P0 | SYSTEM | Derived, never typed by a user; recomputed in the same transaction as allocation changes | US-036 |
| FR-041 | Manual match, unmatch and reject of lines, with reason, while the batch is not finalized | P0 | OWNER, FINANCE | Over-allocation of a line → 409; reason required; audited | US-037 |
| FR-042 | Adjustments (compensating entries) with reason; original records never edited | P0 | OWNER, FINANCE | Adjustment has signed amount, currency, reason code, link to original line/batch; goes through review; finalized batch becomes `CORRECTED_BY_ADJUSTMENT` | US-038 |
| FR-043 | Batch review → approve → finalize with separation of duties | P0 | OWNER, FINANCE | Approver ≠ importer (DR-006); concurrent approvals → one effect (T-013); finalized batch immutable; snapshot hash stored | US-039 |
| FR-044 | Reconciliation report and export | P0 | OWNER, FINANCE | Export cells beginning with `=`, `+`, `-`, `@`, tab or CR are neutralized (T-063); amounts exported as decimal strings with currency column | US-040 |

### 3.6 Integrations and jobs (M6)

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-045 | Connect a WooCommerce store: store URL + consumer key/secret + webhook secret | P0 | OWNER | URL must be `https`, public DNS, not private/link-local/metadata IP after resolution (SSRF, T-031); secrets encrypted at rest; test call verifies read access; audited | US-041 |
| FR-046 | Webhook receiver following the 9-step ingestion sequence ([08](08_INTEGRATIONS.md) §3) | P0 | SYSTEM | Raw body ≤ 1 MB; signature verified with constant-time compare; 2xx only after inbox persistence; duplicates no-op | US-042 |
| FR-047 | Backfill / periodic reconciliation sync via REST API (cursor by `modified` time with overlap window) | P0 | SYSTEM, OWNER (trigger) | Missing orders discovered and ingested idempotently; respects `Retry-After`; resumable cursor | US-043 |
| FR-048 | Failed-job / dead-letter console: search, inspect sanitized error, retry, discard with reason | P0 | OWNER, OPERATIONS_MANAGER | Retry is idempotent; discard requires reason; both audited | US-044 |
| FR-049 | Integration health page: last successful webhook, last sync, failure counts, credential status (never values) | P0 | OWNER, OPERATIONS_MANAGER | Shows "WooCommerce may disable webhook after repeated failures" warning when consecutive failures detected on our side | US-045 |
| FR-050 | Carrier adapter interface (events, statement import) with CSV implementation; Bosta adapter **SIMULATED** with fixtures only | P0 (interface) / P1 (Bosta) | SYSTEM | Contract tests run against CSV adapter and simulated adapter; no network call to a carrier in MVP | US-019 |

### 3.7 Reporting, demo, data rights

| ID | Requirement | P | Roles | Acceptance conditions | Stories |
|---|---|---|---|---|---|
| FR-051 | Overview dashboard with KPI-01…KPI-08 per [01 §9](01_PRODUCT_PRD.md#9-success-metrics-kpis) | P1 | OWNER, OPERATIONS_MANAGER, FINANCE, VIEWER (scoped) | Each tile shows definition tooltip, window, timezone and "insufficient data" state | US-046 |
| FR-052 | CSV exports of orders, exceptions, returns, reconciliation | P1 | per domain | Formula-safe; PII masked unless exporter has reveal permission and opts in (audited) | US-040 |
| FR-053 | Demo mode: visible banner, fictional seed data, reset, blocked external side effects | P0 (M8) | — | Demo flag cannot be enabled on a database containing non-demo workspaces (startup check); outbound integrations disabled | US-047 |
| FR-054 | Customer data deletion/anonymization request executed by OWNER | P1 | OWNER | PII fields replaced with tombstones; financial and audit records keep non-PII facts; audited; legal basis pending counsel (DR-014). **As built (M7 slice 5):** `POST WS/customers/{id}/anonymize` with `{ confirm: "ANONYMIZE" }`, OWNER only, MFA step-up when the workspace requires it, idempotent. Name → `Anonymized customer`, phone and address → null; the store payloads of the customer's orders are redacted and the raw CSV cells of their import rows cleared in the same transaction. Orders, shipments, returns, COD lines and audit rows are unchanged. Not covered: free-text notes typed by staff (the dialog says so), payloads not linked to an order or still unprocessed (the 30-day schedule removes them) | US-048 |

## 4. Non-functional requirements

| ID | Category | Requirement | Measure / acceptance | Tag |
|---|---|---|---|---|
| NFR-001 | Performance | List endpoints (orders, shipments, exceptions) | p95 ≤ 500 ms server time at 5,000 orders / 3,000 shipments fixture on the **documented** test machine; aspirational ≤ 300 ms | DOCUMENTED HYPOTHESIS |
| NFR-002 | Performance | Action Center first page | p95 ≤ 1 s end-to-end on fixture, desktop Chrome, unthrottled; report throttled separately | DOCUMENTED HYPOTHESIS |
| NFR-003 | Performance / abuse | CSV preview of 5,000 rows | ≤ 30 s; hard caps 5 MB, 5,000 rows, 50 columns, 2,000 chars per cell | DOCUMENTED HYPOTHESIS |
| NFR-004 | Availability | Pilot environment | No SLA promised; health endpoint + uptime check; target to be set after hosting decision DR-018 | UNKNOWN |
| NFR-005 | Accessibility | WCAG 2.2 AA for all MVP screens | axe: 0 serious/critical; manual keyboard + screen reader sample per [10](10_TEST_STRATEGY.md) §7 | Owner constraint |
| NFR-006 | Responsive | 360, 390, 768, 1024, 1440, 1920 px; 200% and 400% zoom | No loss of content/function; no page-level horizontal scroll except labelled table regions | Owner constraint |
| NFR-007 | i18n / RTL | English-first; all strings via localization keys; logical CSS properties; `dir` switch works | RTL smoke screenshots on 4 key screens (V1.1 translation) | Owner constraint |
| NFR-008 | Observability | Structured JSON logs with request ID, workspace hash, no secrets/PII; `/health/live`, `/health/ready` | Log-redaction test T-040 | Owner constraint |
| NFR-009 | Recovery | RPO ≤ 24 h, RTO ≤ 4 h for pilot | Isolated restore drill evidence ([11](11_DEPLOYMENT.md)) | DOCUMENTED HYPOTHESIS |
| NFR-010 | Security | Selected OWASP ASVS 5.0.0 controls ([09](09_SECURITY_THREAT_MODEL.md)) | SEC-### tests green; no certification claim | Owner constraint |
| NFR-011 | Privacy / retention | Defaults: audit 24 months, raw webhook payloads 30 days, import files 90 days, session records 30 days after expiry | Retention job evidence; values pending DR-021. **As built (M7 slice 5):** daily worker sweep `retention`: processed inbox payloads replaced by `{"redacted": true}` (hash and facts kept); import previews left open 90 days discarded by the system; finished imports lose their file bytes and, for order imports, the raw row cells; sessions deleted 30 days after expiry or revocation and audit rows after 24 months by owner-rights database functions | DR-021 APPROVED for the demo (counsel pending) |
| NFR-012 | Compatibility | Latest 2 versions of Chrome, Edge, Firefox, Safari; Android Chrome | E2E on Chromium + WebKit + Firefox in CI (M7) | DOCUMENTED HYPOTHESIS |
| NFR-013 | Reliability | Every mutating endpoint accepts `Idempotency-Key`; required on create/financial commands | Replay returns original response (T-039) | Owner constraint |
| NFR-014 | Concurrency | No lost updates: optimistic `version` on mutable aggregates; row locks for quantity/allocation invariants | Race tests T-013, T-046, T-070 | Owner constraint |
| NFR-015 | Auditability | Audit is append-only at DB privilege level | T-041 | Owner constraint |
| NFR-016 | Maintainability | Module boundaries enforced by lint rule (no cross-module imports except via public module API) | CI lint (M1) | DOCUMENTED HYPOTHESIS |
| NFR-017 | Privacy | PII minimization and role-based masking | T-038, T-040 | Owner constraint |
| NFR-018 | Time | UTC storage, IANA timezone presentation, DST-safe | T-071 | Owner constraint |
| NFR-019 | Money | Integer minor units, explicit currency, no floats anywhere in money path | Static check (lint ban on `parseFloat`/`Number()` in money module) + property tests | Owner constraint |
| NFR-020 | Test depth | State-machine and money modules ≥ 90% branch coverage; integration tests on real PostgreSQL | Coverage report; coverage ≠ correctness ([10](10_TEST_STRATEGY.md)) | DOCUMENTED HYPOTHESIS |

## 5. Permission matrix (proposed default — DR-019)

`Y` = allowed, `N` = denied, `S` = scoped (condition in the note). Every row is also limited to the caller's workspace. Configurable permissions are **V2**; MVP uses this fixed matrix.

| Permission key | OWNER | OPERATIONS_MANAGER | SUPPORT_AGENT | FINANCE | VIEWER | Note |
|---|---|---|---|---|---|---|
| `workspace.settings.manage` | Y | N | N | N | N | timezone, business hours, SLA, return policy |
| `member.manage` (invite, role, remove) | Y | N | N | N | N | last-OWNER guard |
| `integration.manage` (secrets) | Y | N | N | N | N | values never returned after save |
| `integration.health.read` | Y | Y | N | N | N | |
| `audit.read` | Y | S | S | S | N | OPS: operational categories; SUPPORT: own actions; FINANCE: financial categories |
| `order.read` | Y | Y | Y | S | Y | FINANCE: fields needed for reconciliation |
| `customer.pii.reveal` | Y | Y | S | N | N | SUPPORT: only for orders linked to an exception/return assigned to them; always audited |
| `order.create` / `order.import` | Y | Y | N | N | N | SUPPORT policy-defined → N by default |
| `order.transition` | Y | Y | N | N | N | |
| `note.create` | Y | Y | Y | S | N | FINANCE: COD-linked entities only |
| `shipment.manage` / `shipment.import_events` | Y | Y | N | N | N | |
| `status_mapping.manage` | Y | Y | N | N | N | |
| `exception.read` | Y | Y | Y | S | Y | FINANCE: category `COD` |
| `exception.create` | Y | Y | Y | S | N | FINANCE: category `COD` |
| `exception.assign` | Y | Y | S | S | N | SUPPORT: self-claim unassigned only; FINANCE: category `COD`, self-claim or assign to FINANCE/OWNER (§6.3) |
| `exception.transition` | Y | Y | S | S | N | SUPPORT: assigned to self; FINANCE: category `COD` |
| `exception.close` / `exception.reopen` | Y | Y | N | S | N | FINANCE: category `COD` |
| `exception.bulk` | Y | Y | N | N | N | |
| `return.create` | Y | Y | Y | N | N | |
| `return.review` (approve/reject/reopen) | Y | Y | N | N | N | covers R3, R4, R11, R12 |
| `return.receive_inspect` | Y | Y | Y | N | N | also marks in transit (R5) |
| `return.cancel` | Y | Y | S | N | N | SUPPORT: returns they created, before receipt (R10) |
| `return.resolution.record` | Y | Y | N | Y | N | |
| `return.read` | Y | Y | Y | Y | Y | |
| `cod.read` | Y | S | N | Y | N | OPS: shipment-level settlement status only |
| `cod.statement.import` | Y | N | N | Y | N | |
| `cod.fee_agreement.manage` | Y | N | N | Y | N | |
| `cod.match.manage` (match/unmatch/reject) | Y | N | N | Y | N | |
| `cod.adjustment.create` | Y | N | N | Y | N | |
| `cod.batch.submit` | Y | N | N | Y | N | |
| `cod.batch.approve` | S | N | N | S | N | Approver ≠ importer of that batch (DR-006) |
| `cod.batch.finalize` | Y | N | N | Y | N | |
| `jobs.read` / `jobs.retry` / `jobs.discard` | Y | Y | N | N | N | |
| `report.read` | Y | Y | N | S | Y | FINANCE: COD reports |
| `export.create` | Y | Y | N | S | N | FINANCE: COD exports |
| `data_subject.request.execute` | Y | N | N | N | N | FR-054 |

## 6. State machines

Common rules for **every** transition:
1. Executed by a command handler inside one DB transaction: lock/version check → guard → state change → history row → audit event → outbox event.
2. The command carries `expected_version`; mismatch → 409 `VERSION_CONFLICT` (no retry by server).
3. Mutating API calls accept `Idempotency-Key`; a replay with the same key and same body returns the stored response; same key + different body → 422 `IDEMPOTENCY_KEY_REUSED`.
4. Illegal transition → 409 `ILLEGAL_TRANSITION` with `current_state` and `allowed_transitions`; nothing written except a security/ops metric.
5. `SYSTEM` actor = worker acting on an external event or schedule; still audited with `actor_type = SYSTEM` and the source event ID.

### 6.1 Order commercial status

States: `DRAFT`, `CONFIRMED`, `PROCESSING`, `ON_HOLD`, `FULFILLED`, `CANCEL_REQUESTED`, `CANCELLED`, `CLOSED`. "Return requested" is **not** an order state — it is a Return entity.

```mermaid
stateDiagram-v2
    [*] --> DRAFT: manual create
    [*] --> CONFIRMED: import / storefront sync
    DRAFT --> CONFIRMED
    DRAFT --> CANCELLED
    CONFIRMED --> PROCESSING
    CONFIRMED --> ON_HOLD
    CONFIRMED --> CANCELLED
    PROCESSING --> FULFILLED
    PROCESSING --> ON_HOLD
    PROCESSING --> CANCEL_REQUESTED
    ON_HOLD --> CANCEL_REQUESTED
    ON_HOLD --> CONFIRMED: resume
    ON_HOLD --> PROCESSING: resume
    ON_HOLD --> CANCELLED
    CANCEL_REQUESTED --> CANCELLED
    CANCEL_REQUESTED --> PROCESSING: cancellation withdrawn
    FULFILLED --> CLOSED
    CANCELLED --> [*]
    CLOSED --> [*]
```

| # | From → To | Actor | Preconditions / guard | Transaction writes | Outbox event |
|---|---|---|---|---|---|
| O1 | ∅ → DRAFT | OWNER, OPS | Manual order; validated items/amounts/currency | order, items, history, audit | `order.created` |
| O2 | ∅ → CONFIRMED | SYSTEM (CSV, WooCommerce) | Unique `(workspace, source, external_id)`; mapped source status (DR-016) | order, items, customer link, history, audit | `order.ingested` |
| O3 | DRAFT → CONFIRMED | OWNER, OPS | ≥ 1 item; totals consistent | history, audit | `order.confirmed` |
| O4 | DRAFT → CANCELLED | OWNER, OPS | reason | history, audit | `order.cancelled` |
| O5 | CONFIRMED → PROCESSING | OWNER, OPS, SYSTEM | storefront status maps to processing, or manual | history, audit | `order.processing` |
| O6 | CONFIRMED/PROCESSING → ON_HOLD | OWNER, OPS | reason; stores `held_from_status` | history, audit | `order.held` |
| O7 | ON_HOLD → `held_from_status` | OWNER, OPS | target must equal stored `held_from_status` | history, audit | `order.resumed` |
| O8 | CONFIRMED/ON_HOLD → CANCELLED | OWNER, OPS, SYSTEM | **no shipment** beyond `CREATED`/`READY_FOR_PICKUP`; otherwise use O9 | history, audit; shipments in `CREATED`/`READY_FOR_PICKUP` cancelled in the same tx through the shipments module's public command (S2) | `order.cancelled` |
| O9 | PROCESSING/ON_HOLD → CANCEL_REQUESTED | OWNER, OPS, SYSTEM | active shipment exists (beyond `READY_FOR_PICKUP`) | history, audit, exception `CANCEL_AFTER_HANDOVER` | `order.cancel_requested` |
| O10 | CANCEL_REQUESTED → CANCELLED | OWNER, OPS, SYSTEM | all shipments `CANCELLED` or `RETURNED`, **or** manager decision with reason | history, audit | `order.cancelled` |
| O11 | CANCEL_REQUESTED → PROCESSING | OWNER, OPS | reason | history, audit | `order.cancel_withdrawn` |
| O12 | PROCESSING → FULFILLED | SYSTEM, OWNER, OPS | ≥ 1 shipment reached `PICKED_UP` or later, or manual evidence note | history, audit | `order.fulfilled` |
| O13 | FULFILLED → CLOSED | SYSTEM, OWNER, OPS | all shipments terminal; no non-terminal return or exception; ≥ 14 days since last delivery (configurable) | history, audit | `order.closed` |

**Illegal (examples tested):** any transition out of `CANCELLED` or `CLOSED`; `FULFILLED → CANCELLED`; `DRAFT` for imported orders; any transition by `SUPPORT_AGENT`, `FINANCE`, `VIEWER`.
**Storefront conflict policy:** when the storefront reports `cancelled` (or `refunded`) for an order already `FULFILLED`, OrderBridge records `source_status` and the raw event, does **not** change commercial status, and opens a `STOREFRONT_CONFLICT` exception. Edit-after-fulfillment from the storefront (items/amount change) is stored as a new `order_revisions` row and opens `STOREFRONT_CONFLICT`; COD expected amounts are **not** silently changed.

### 6.2 Shipment logistics status

States: `CREATED`, `READY_FOR_PICKUP`, `PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERY_FAILED`, `DELIVERED`, `RETURN_INITIATED`, `RETURN_IN_TRANSIT`, `RETURNED`, `LOST`, `CANCELLED`, `UNKNOWN`.

```mermaid
stateDiagram-v2
    [*] --> CREATED
    [*] --> UNKNOWN: imported with unmapped status
    UNKNOWN --> CREATED
    UNKNOWN --> IN_TRANSIT
    CREATED --> READY_FOR_PICKUP
    CREATED --> PICKED_UP
    CREATED --> CANCELLED
    READY_FOR_PICKUP --> PICKED_UP
    READY_FOR_PICKUP --> CANCELLED
    PICKED_UP --> IN_TRANSIT
    PICKED_UP --> OUT_FOR_DELIVERY
    IN_TRANSIT --> OUT_FOR_DELIVERY
    IN_TRANSIT --> DELIVERY_FAILED
    IN_TRANSIT --> RETURN_INITIATED
    IN_TRANSIT --> LOST
    OUT_FOR_DELIVERY --> DELIVERED
    OUT_FOR_DELIVERY --> DELIVERY_FAILED
    OUT_FOR_DELIVERY --> IN_TRANSIT: rescheduled
    DELIVERY_FAILED --> OUT_FOR_DELIVERY: re-attempt
    DELIVERY_FAILED --> IN_TRANSIT
    DELIVERY_FAILED --> RETURN_INITIATED
    RETURN_INITIATED --> RETURN_IN_TRANSIT
    RETURN_INITIATED --> RETURNED
    RETURN_IN_TRANSIT --> RETURNED
    RETURN_IN_TRANSIT --> LOST
    DELIVERED --> RETURN_INITIATED: reversal, opens exception
    LOST --> DELIVERED: found, opens exception
    LOST --> RETURNED: found, opens exception
    DELIVERED --> [*]
    RETURNED --> [*]
    CANCELLED --> [*]
```

`UNKNOWN` may also move to any state reachable from `CREATED` once a mapped event arrives; the diagram shows two examples. A merchant declaration of `LOST` (S5) is allowed from **any** non-terminal state; the diagram shows only the carrier-driven `LOST` edges.

**Event application algorithm (FR-021)** — executed by the shipment event handler for each normalized event `e` against shipment `s` under `SELECT … FOR UPDATE` on `s`:

1. Insert `e` into `shipment_events` (append-only). Duplicate key `(workspace, carrier_account, provider_event_key)` or fingerprint → stop, no effect.
2. If `e.normalized_status = UNKNOWN` → `applied = false`, reason `UNMAPPED`; ensure open `UNMAPPED_STATUS` exception; stop.
3. Order key: provider sequence if the provider supplies one; else `provider_occurred_at` (UTC) with tie-break on `received_at`. If `e` is older than `s.last_applied_event` → `applied = false`, reason `OUT_OF_ORDER`; if `e` would imply a *different terminal* outcome (e.g. old `DELIVERED` after newer `RETURN_INITIATED`) → open `ORDERING_CONFLICT`; stop.
4. If `s.status → e.normalized_status` is legal (diagram) → apply; update `s.last_applied_event_id`, `s.version`; history + audit + outbox `shipment.status_changed`.
5. If newer but illegal → `applied = false`, reason `ILLEGAL_TRANSITION`; open `ORDERING_CONFLICT` for review.
6. Same-state events (e.g. repeated `IN_TRANSIT` hub scans) → stored, `applied = true`, no status change, `last_event_at` updated.

| # | Transition | Actor | Guard | Side effects |
|---|---|---|---|---|
| S1 | ∅ → CREATED | OWNER, OPS, SYSTEM | order not `CANCELLED`/`CLOSED`; tracking uniqueness | `shipment.created` |
| S2 | CREATED/READY_FOR_PICKUP → CANCELLED | OWNER, OPS, SYSTEM | carrier not yet in possession | `shipment.cancelled` |
| S3 | carrier-driven transitions in diagram | SYSTEM | algorithm above | `shipment.status_changed`; rules may open exceptions |
| S4 | DELIVERED → RETURN_INITIATED | SYSTEM | newer carrier event | opens `DELIVERY_REVERSED`; flags COD allocations for review |
| S5 | any non-terminal → LOST | SYSTEM, OPS (declared) | OPS declaration requires reason and sets `lost_declared_by_merchant = true` | opens `LOST_PARCEL` |
| S6 | LOST → DELIVERED/RETURNED | SYSTEM | carrier event | opens `ORDERING_CONFLICT` for verification |

**Illegal (examples tested):** `CANCELLED → *`; `RETURNED → *`; `DELIVERED → IN_TRANSIT`; manual edit of carrier-driven status by any role (only S2 and S5 are manual).

### 6.3 Exception workflow

States: `OPEN`, `ASSIGNED`, `IN_PROGRESS`, `WAITING_EXTERNAL`, `RESOLVED`, `CLOSED`. Snooze is a field (`snoozed_until`, `snooze_reason`) on `OPEN`/`ASSIGNED`, not a state. Escalation is a field (`escalated_at`, severity raise), not a state.

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> ASSIGNED: assign / claim
    OPEN --> RESOLVED: auto-cleared / false positive
    ASSIGNED --> ASSIGNED: reassign
    ASSIGNED --> IN_PROGRESS
    ASSIGNED --> RESOLVED: auto-cleared
    IN_PROGRESS --> WAITING_EXTERNAL
    WAITING_EXTERNAL --> IN_PROGRESS: resume / follow-up due
    IN_PROGRESS --> RESOLVED
    WAITING_EXTERNAL --> RESOLVED
    RESOLVED --> CLOSED
    RESOLVED --> IN_PROGRESS: reopen
    CLOSED --> OPEN: reopen within 30 days
    CLOSED --> [*]
```

| # | Transition | Actor | Guard | Writes / event |
|---|---|---|---|---|
| E1 | ∅ → OPEN | SYSTEM rule; OWNER, OPS, SUPPORT (manual) | no active exception with same `incident_key` (partial unique index) | exception, action, audit / `exception.opened` |
| E2 | OPEN → ASSIGNED | OWNER, OPS; SUPPORT self-claim | assignee active & permitted for category; `expected_version` | action, audit / `exception.assigned` |
| E3 | ASSIGNED → ASSIGNED | OWNER, OPS | new assignee ≠ current | action, audit / `exception.assigned` |
| E4 | ASSIGNED → IN_PROGRESS | assignee, OWNER, OPS | — | action / `exception.started` |
| E5 | IN_PROGRESS → WAITING_EXTERNAL | assignee, OWNER, OPS | note + `follow_up_at` (future) | action / `exception.waiting` |
| E6 | WAITING_EXTERNAL → IN_PROGRESS | assignee, OWNER, OPS; SYSTEM at `follow_up_at` | — | action / `exception.resumed` |
| E7 | IN_PROGRESS/WAITING_EXTERNAL → RESOLVED | assignee, OWNER, OPS | `resolution_code` + note | action / `exception.resolved` |
| E8 | OPEN/ASSIGNED → RESOLVED | SYSTEM (auto-clear for rule types flagged auto-resolvable); OWNER, OPS (`FALSE_POSITIVE`) | trigger condition no longer true, or reason | action / `exception.resolved` |
| E9 | RESOLVED → CLOSED | OWNER, OPS; SYSTEM after 72 h without reopen | — | action / `exception.closed` |
| E10 | RESOLVED → IN_PROGRESS | OWNER, OPS | reason | action / `exception.reopened` |
| E11 | CLOSED → OPEN | OWNER, OPS | reason; `closed_at` ≤ 30 days ago; incident key not active elsewhere | action / `exception.reopened` |

FINANCE has the OWNER/OPS rights above **only for category `COD`** exceptions. SUPPORT_AGENT can perform E4–E7 only on exceptions assigned to them.

#### 6.3.1 Exception types (rule catalogue — initial)

| Type | Category | Trigger (summary) | Default severity | Auto-resolvable | Incident key |
|---|---|---|---|---|---|
| `DELIVERY_FAILED` | LOGISTICS | shipment enters `DELIVERY_FAILED` | S2 | yes, when `DELIVERED` | `shipment:{id}:delivery_failed` |
| `STUCK_IN_TRANSIT` | LOGISTICS | no applied event for N business days (default 3) in `PICKED_UP`/`IN_TRANSIT` | S3 | yes, on next applied event | `shipment:{id}:stuck` |
| `RETURN_TO_ORIGIN` | LOGISTICS | shipment enters `RETURN_INITIATED` | S2 | no | `shipment:{id}:rto` |
| `DELIVERY_REVERSED` | LOGISTICS | shipment transition S4 (§6.2) | S1 | no | `shipment:{id}:reversed` |
| `LOST_PARCEL` | LOGISTICS | shipment transition S5 (§6.2) | S1 | no | `shipment:{id}:lost` |
| `ORDERING_CONFLICT` | DATA | algorithm steps 3/5; shipment transition S6 (§6.2) | S2 | no | `shipment:{id}:ordering:{event_id}` |
| `UNMAPPED_STATUS` | DATA | unknown provider code | S3 | yes, when mapping added and events re-evaluated | `carrier:{id}:code:{raw}` |
| `CANCEL_AFTER_HANDOVER` | COMMERCIAL | order transition O9 (§6.1) | S2 | yes, on O10/O11 | `order:{id}:cancel_after_handover` |
| `STOREFRONT_CONFLICT` | COMMERCIAL | storefront change after fulfilment | S2 | no | `order:{id}:storefront:{revision}` |
| `RETURN_OVERDUE` | RETURNS | approved return without transit/receipt for N days (default 10) | S3 | yes | `return:{id}:overdue` |
| `COD_DISCREPANCY` | COD | statement line in `NEEDS_REVIEW` or shipment `SHORT_PAID`/`OVERPAID`/`REVERSED` | S2 | yes, when batch finalized with decision | `shipment:{id}:cod` |
| `COD_NOT_REMITTED` | COD | `DELIVERED` COD shipment with no allocation after N days (default 14, per fee agreement) | S2 | yes, on allocation | `shipment:{id}:cod_missing` |
| `SYNC_FAILURE` | INTEGRATION | job dead-lettered or webhook verification failures above threshold | S2 | no | `integration:{id}:sync` |
| `MANUAL` | any | user | chosen | no | `manual:{uuid}` |

Resolution codes: `CUSTOMER_CONTACTED_REDELIVERY`, `RETURNED_TO_STOCK`, `CARRIER_CLAIM_FILED`, `ORDER_CANCELLED`, `DATA_CORRECTED`, `MAPPING_ADDED`, `PAYMENT_CONFIRMED`, `WRITE_OFF_APPROVED` (FINANCE/OWNER only, COD category), `FALSE_POSITIVE`, `AUTO_CLEARED`, `OTHER` (note ≥ 20 chars).

#### 6.3.2 SLA

- `sla_due_at` = `created_at` + SLA hours for the type, counted **in workspace business hours** (default proposal DR-020: Saturday–Thursday 10:00–18:00 `Africa/Cairo`, Friday closed, holiday list maintained manually by OWNER).
- SLA clock does not pause in `WAITING_EXTERNAL` in MVP (simpler, conservative); waiting time is reported separately.
- "Due soon" = ≤ 2 business hours remaining. "Breached" = now > `sla_due_at` and not `RESOLVED`/`CLOSED`. A breach flag is never cleared by recomputation.
- `breached_at` is stamped by the SLA sweep job (target cadence 1 minute) and by any command that touches the exception; the Action Center sorts on `breached_at is not null`, so a newly breached item may lag by at most one sweep interval. The UI computes the countdown live.
- Default SLA hours (DR-020): S1 = 4, S2 = 8, S3 = 16, S4 = 40.

#### 6.3.3 Action Center ordering (deterministic)

Sort key tuple, ascending unless noted:
1. `breached` (true first)
2. `severity` (S1 first)
3. `sla_due_at`
4. `created_at`
5. `id` (tie-breaker for stable cursor pagination)

Snoozed exceptions (`snoozed_until > now`) are excluded from the default tab and shown in a "Snoozed" tab.

### 6.4 Return / exchange workflow

States: `REQUESTED`, `ELIGIBILITY_REVIEW`, `APPROVED`, `REJECTED`, `RETURN_IN_TRANSIT`, `RECEIVED`, `INSPECTED`, `RESOLUTION_RECORDED`, `CLOSED`, `CANCELLED`. "Reopen" is a transition, recorded as an event.

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> ELIGIBILITY_REVIEW: validation passed
    REQUESTED --> CANCELLED
    ELIGIBILITY_REVIEW --> APPROVED
    ELIGIBILITY_REVIEW --> REJECTED
    ELIGIBILITY_REVIEW --> CANCELLED
    APPROVED --> RETURN_IN_TRANSIT
    APPROVED --> RECEIVED: drop-off received
    APPROVED --> CANCELLED
    RETURN_IN_TRANSIT --> RECEIVED
    RECEIVED --> INSPECTED
    RECEIVED --> RESOLUTION_RECORDED: policy skips inspection
    INSPECTED --> RESOLUTION_RECORDED
    RESOLUTION_RECORDED --> CLOSED
    REJECTED --> ELIGIBILITY_REVIEW: reopen
    CANCELLED --> ELIGIBILITY_REVIEW: reopen
    CLOSED --> INSPECTED: reopen to amend resolution
    CLOSED --> [*]
```

| # | Transition | Actor | Guard | Writes / event |
|---|---|---|---|---|
| R1 | ∅ → REQUESTED | OWNER, OPS, SUPPORT | order items exist; qty ≥ 1 | return, items, audit / `return.requested` |
| R2 | REQUESTED → ELIGIBILITY_REVIEW | SYSTEM (same tx as R1 when data is available) | quantity cap under lock (FR-030); window flag computed | event / `return.validated` |
| R3 | ELIGIBILITY_REVIEW → APPROVED | OWNER, OPS | — | `return.approved` |
| R4 | ELIGIBILITY_REVIEW → REJECTED | OWNER, OPS | reason code | releases reserved qty / `return.rejected` |
| R5 | APPROVED → RETURN_IN_TRANSIT | OWNER, OPS, SUPPORT; SYSTEM (linked shipment event) | return shipment linked | `return.in_transit` |
| R6 | APPROVED/RETURN_IN_TRANSIT → RECEIVED | OWNER, OPS, SUPPORT | per-item received qty ≤ approved qty | `return.received` |
| R7 | RECEIVED → INSPECTED | OWNER, OPS, SUPPORT | condition for every received item | `return.inspected` |
| R8 | INSPECTED → RESOLUTION_RECORDED | OWNER, OPS, FINANCE | resolution type; refund decision amount ≤ refundable cap (§7.4) | `return.resolution_recorded`; if the order has a non-reversed COD allocation → proposed COD adjustment |
| R9 | RESOLUTION_RECORDED → CLOSED | OWNER, OPS | — | `return.closed` |
| R10 | REQUESTED/ELIGIBILITY_REVIEW/APPROVED → CANCELLED | OWNER, OPS, SUPPORT (own request) | not yet received | releases reserved qty / `return.cancelled` |
| R11 | REJECTED/CANCELLED → ELIGIBILITY_REVIEW | OWNER, OPS | reason; re-check caps under lock | `return.reopened` |
| R12 | CLOSED → INSPECTED | OWNER, OPS | reason; previous resolution kept as superseded revision | `return.reopened` |
| R13 | RECEIVED → RESOLUTION_RECORDED | OWNER, OPS, FINANCE | only when workspace policy `require_inspection = false` (FR-036); same guards as R8 | `return.resolution_recorded` |

**Illegal (examples tested):** `RECEIVED → CANCELLED`; resolution without inspection when policy requires inspection; received qty > approved qty; any transition by `VIEWER`; `FINANCE` approving eligibility.

### 6.5 COD reconciliation (three dimensions)

#### 6.5.1 Statement import batch (technical lifecycle)

`UPLOADED → PARSED → COMMITTED`, with `DISCARDED` (user) and `FAILED` (parse error) from `UPLOADED`/`PARSED`. Only `COMMITTED` batches create statement lines and enter review.

#### 6.5.2 Line matching status

`UNMATCHED`, `CANDIDATE`, `NEEDS_REVIEW`, `MATCHED`, `REJECTED`.

```mermaid
stateDiagram-v2
    [*] --> UNMATCHED
    UNMATCHED --> CANDIDATE: matching run found shipment
    UNMATCHED --> NEEDS_REVIEW: no unique shipment
    CANDIDATE --> MATCHED: all strict criteria hold
    CANDIDATE --> NEEDS_REVIEW: any criterion fails
    NEEDS_REVIEW --> MATCHED: finance decision with reason
    NEEDS_REVIEW --> REJECTED: not ours / duplicate
    MATCHED --> UNMATCHED: unmatch before finalize
    REJECTED --> NEEDS_REVIEW: undo before finalize
```

**Strict auto-match criteria** (all must hold, otherwise `NEEDS_REVIEW` with every failing reason code):

| Criterion | Reason code if it fails |
|---|---|
| Line has tracking number (or provider shipment ID) | `MISSING_IDENTIFIER` |
| Exactly one shipment in the same workspace **and** carrier account with that normalized identifier | `TRACKING_NOT_FOUND` / `TRACKING_AMBIGUOUS` |
| Line currency = shipment expected currency = `EGP` | `CURRENCY_MISMATCH` |
| Shipment status indicates collection under the fee agreement (default `DELIVERED`) | `STATUS_NOT_COLLECTED` |
| Fee agreement effective on shipment delivery date exists | `FEE_UNKNOWN` |
| Line fee (if present) equals expected fee per agreement | `FEE_MISMATCH` |
| Line amount equals remaining expected remittance | `AMOUNT_SHORT` / `AMOUNT_OVER` |
| Line amount > 0 | `NEGATIVE_AMOUNT` / `ZERO_AMOUNT` |
| Line not already allocated in another batch (same line key / fingerprint) | `DUPLICATE_LINE` |
| Statement header total (if present) = Σ lines | `STATEMENT_TOTAL_MISMATCH` (applies to every line in the batch) |
| No unconfigured tax/discount column non-zero | `UNCONFIGURED_DEDUCTION` |

Name or phone similarity is **never** a matching criterion (T-015).

#### 6.5.3 Settlement status (per shipment, derived)

| Status | Rule (amounts in piasters; `E` = expected remittance, `A` = Σ allocations in batches not `DISCARDED`) |
|---|---|
| `NOT_RECEIVED` | `A = 0` and no reversal |
| `PARTIAL` | `0 < A < E` and shipment not marked `final_settlement` |
| `COMPLETE` | `A = E` |
| `OVERPAID` | `A > E` |
| `SHORT_PAID` | `0 ≤ A < E` and (`final_settlement = true` set by FINANCE or carrier line flag, or settlement window elapsed per fee agreement) |
| `REVERSED` | a negative allocation/adjustment brought `A ≤ 0` after a positive payment |

Evaluation order (first rule that holds wins): `REVERSED` → `OVERPAID` → `COMPLETE` → `SHORT_PAID` → `PARTIAL` → `NOT_RECEIVED`. Open questions (which batch review states count toward `A`; status when `E` is unknown because no fee agreement exists) are recorded in [M0_FINAL_REVIEW](milestones/M0_FINAL_REVIEW.md) F-04/F-05 for M5 planning.

#### 6.5.4 Review status (per batch)

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> IN_REVIEW: submit
    IN_REVIEW --> DRAFT: returned with comments
    IN_REVIEW --> APPROVED: approve
    APPROVED --> FINALIZED: finalize
    FINALIZED --> CORRECTED_BY_ADJUSTMENT: later adjustment finalized
```

| # | Transition | Actor | Guard | Writes / event |
|---|---|---|---|---|
| C1 | DRAFT → IN_REVIEW | OWNER, FINANCE | no line `UNMATCHED`/`CANDIDATE`; every `NEEDS_REVIEW` line has a decision (accept with reason, or `REJECTED`) | `cod.batch.submitted` |
| C2 | IN_REVIEW → DRAFT | OWNER, FINANCE | comment | `cod.batch.returned` |
| C3 | IN_REVIEW → APPROVED | OWNER, FINANCE (≠ importer) | `expected_version`; MFA-verified session when DR-009 enabled | `cod.batch.approved` |
| C4 | APPROVED → FINALIZED | OWNER, FINANCE | snapshot hash of lines + allocations stored; lines become immutable | `cod.batch.finalized` |
| C5 | FINALIZED → CORRECTED_BY_ADJUSTMENT | SYSTEM | an adjustment referencing this batch was finalized | `cod.batch.corrected` |

**Adjustments** (FR-042) follow the same review lifecycle `DRAFT → IN_REVIEW → APPROVED → FINALIZED` with approver ≠ creator (DB-06); finalizing an adjustment triggers C5 on the referenced batch.

**Illegal (examples tested):** any edit of lines/allocations in `APPROVED`/`FINALIZED`; approval by importer; `FINALIZED → DRAFT`; deleting a committed batch (only `DISCARDED` before commit).

#### 6.5.5 As built in M5 (2026-11-15)

The three dimensions are built as specified. Details chosen while building are DR-052 (a)–(o) in [18](18_DECISION_REGISTER.md); the main ones: the expected collection is known only for an order with exactly one outbound shipment (`MULTIPLE_SHIPMENTS` otherwise); allocations change only while a statement is `DRAFT`; a line with an unknown expectation can only be rejected or re-matched; an adjustment the system proposed (refund after payout) may not be approved by the person who submitted it; settlement shows a final figure (finalized items only) and a provisional one (also committed statements), labelled as such.

## 7. Money and time semantics

### 7.1 Representation
- All amounts: `bigint` minor units (`*_minor`) + `currency char(3)`; MVP check constraint `currency = 'EGP'` (DR-004). 1 EGP = 100 piasters.
- Separate fields on order: `items_subtotal_minor`, `shipping_charged_to_customer_minor`, `discount_minor`, `cod_amount_due_minor` (what the courier should collect), `prepaid_amount_minor`.
- Separate fields on shipment COD expectation: `cod_expected_collect_minor`, `expected_merchant_fees_minor`, `expected_remittance_minor` (derived and stored with the fee-agreement version used).
- Statement line: `collected_minor`, `fee_minor`, `adjustment_minor`, `net_remitted_minor` (signed), each nullable when absent — **absence is not zero**.

### 7.2 Formula (contract-specific, not universal)
`expected_remittance_minor = eligible_collected_minor − validated_merchant_fees_minor + validated_adjustments_minor`
Applies only when the fee agreement declares model `COLLECT_FULL_DEDUCT_FEES`. Any other model (customer-paid shipping, failed-delivery fee, VAT on fees, prepayments) requires its own approved formula version; until then lines route to `NEEDS_REVIEW` (`UNCONFIGURED_DEDUCTION`).

### 7.3 Parsing and rounding
- Parse decimal strings with an exact decimal parser into minor units. More than 2 fractional digits → row error, **no rounding**, unless the mapping profile explicitly declares a rounding mode (`HALF_EVEN`) — then the line is flagged `ROUNDED`.
- Thousands/decimal separators declared per mapping profile; Arabic-Indic digits (٠–٩) normalized with a recorded flag.
- Percent fees compute in integer arithmetic: `fee = (amount_minor × basis_points + 5000) / 10000` using half-up on the final division (documented, tested T-019); any other rule needs an agreement setting.
- No FX conversion anywhere. Different currency → `CURRENCY_MISMATCH`.

### 7.4 Refund decision cap
`refundable_cap_minor` for a return = Σ (approved item qty × unit price paid after discount allocation) − Σ prior refund decisions for those items. Shipping refund is a separate explicit field. Decision > cap → 422.

### 7.5 Time
- Store `timestamptz` (UTC). Never store local wall time without zone.
- Provider timestamps: keep raw string, parsed UTC value, and `assumed_timezone` when the source has no offset (mapping profile default `Africa/Cairo`, flagged).
- Presentation and KPI windows in the workspace IANA timezone (default `Africa/Cairo`); never a fixed `+02:00` offset because Egyptian DST rules have changed over time — rely on the IANA tz database shipped with the runtime and record its version in reports.
- Business-day and week definitions (DR-020, DR-023): week Saturday–Friday; business hours per §6.3.2.
- Statement dates without time are stored as `date` interpreted in workspace timezone.

## 8. Boundary scenarios

Each scenario maps to tests in [10_TEST_STRATEGY.md](10_TEST_STRATEGY.md).

| ID | Scenario | Expected behaviour | Tests |
|---|---|---|---|
| BS-01 | Order CSV has the same `external_id` twice | Both rows flagged `DUPLICATE_IN_FILE`; neither committed unless user picks one | T-061 |
| BS-02 | Order CSV row matches an existing order | Flag `ALREADY_EXISTS`; offer "skip"; never overwrite commercial data from CSV | T-061 |
| BS-03 | Malformed CSV (wrong delimiter, ragged rows, bad encoding, BOM) | Preview shows file-level error or per-row diagnostics; nothing committed | T-062 |
| BS-04 | Malicious CSV: formula cells, 50 MB file, 1M rows, zip bomb renamed `.csv`, HTML/script in cells | Size/row caps reject early; cells stored as text; exports neutralized; rendered escaped | T-063, T-064 |
| BS-05 | Storefront cancels an order after the courier picked it up | O9 → `CANCEL_REQUESTED` + `CANCEL_AFTER_HANDOVER` exception; shipment untouched | T-067 |
| BS-06 | Same webhook delivered 3 times | One inbox row; one business effect | T-021 |
| BS-07 | Old `IN_TRANSIT` event arrives after `DELIVERED` | Stored, not applied (`OUT_OF_ORDER`) | T-023 |
| BS-08 | Carrier/store outage for 2 days, then recovery | Backfill sync discovers missed objects; events applied in order key order; no duplicates | T-028 |
| BS-09 | Exception full lifecycle incl. waiting, resolve, reopen within and after 30 days | Per §6.3 | T-069 |
| BS-10 | Partial return of 1 of 3 units; second concurrent request for 3 units | First succeeds; second rejected at cap | T-045, T-046 |
| BS-11 | Return rejected then reopened | R11 re-validates caps | T-049 |
| BS-12 | All 16 COD vectors in [reference/09 §C](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md) | Results as listed there | T-001…T-016 |
| BS-13 | Customer deletion request for a customer with a finalized COD batch | PII anonymized; financial facts retained; audit row | T-042 |
| BS-14 | Invitation accepted after inviter's role was changed / invitation revoked | Revoked → 410; role at acceptance = role on invitation if still valid | T-037 |
| BS-15 | Member removed while holding open exceptions | Exceptions return to `OPEN` unassigned in the same transaction; sessions for that workspace invalid | T-035 |
| BS-16 | Statement uploaded twice (same file) and a corrected version uploaded | Same file blocked; corrected version linked to original, appended, not replacing | T-006, T-012 |
| BS-17 | DST boundary or holiday inside an SLA window | Due time computed with tz database; holiday skipped | T-071 |
