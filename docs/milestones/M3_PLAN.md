# M3 plan: shipments, carrier events, exceptions and Action Center

| | |
|---|---|
| Status | Working plan, written before coding. All §3 decisions **APPROVED** by the owner on 2026-11-09 with the recommended option (docs/18 DR-010, DR-020, DR-037…DR-044) |
| Authorization | "ORDERBRIDGE — M3 MASTER EXECUTION PROMPT" (owner, 2026-11-09) |
| Baseline | `main` at `2b04f419020d456c7fa93feec008b72777d0a74e` (M2 merge, CI run 42587954872 green) |
| Branch | `feature/m3-shipments-exceptions` |
| Progress log | [M3_PROGRESS.md](M3_PROGRESS.md) (resume point after interruptions) |

## 1. Scope

**Stories and requirements:** US-018 … US-027, FR-018 … FR-028, from [02](../02_REQUIREMENTS.md) §3.3, §6.2 and §6.3.

**M2 → M3 integration work**, deferred from M2 by the approved M2 plan:
- order guards that need shipments: O8 cascade (cancel `CREATED`/`READY_FOR_PICKUP` shipments), O9 → `CANCEL_REQUESTED` + `CANCEL_AFTER_HANDOVER`, O10, O11, O12 shipment evidence, O13 close guard;
- order list filters "has open exception" and "carrier";
- order timeline entries for shipment events and exception actions;
- SUPPORT_AGENT scoped contact reveal for orders linked to an exception assigned to them (matrix note, §3 D6).

**Supporting work:**
- business calendar and SLA settings (the business-hours, holidays and SLA parts of FR-009, not built in M1);
- durable jobs, outbox relay, idempotent consumers and scheduled sweeps (ADR-0002);
- E-1: PostgreSQL statement, lock and idle-in-transaction timeouts.

**Not in M3:**
- returns (M4), COD (M5), WooCommerce and webhooks (M6);
- live carrier APIs;
- deployment;
- real data.

COD-category and return-category exceptions keep their types and permission branches, but no M3 rule creates them, because their source records do not exist yet.

Rule types named in `prompts/06` but **not** in the approved catalogue ("unreachable", "address issue") are not invented as rules. Staff record them as `MANUAL` exceptions.

## 2. Vertical slices

| # | Slice | Main outputs |
|---|---|---|
| 1 | Shipment and carrier schema and API | Migration `m3_shipments_exceptions`. Endpoints: carrier accounts, status-mapping versions, create/link shipment, shipment list and detail, S2 cancel, S5 declare lost |
| 2 | Shipment UI and order integration | Shipments list (SCR-10), shipment section on order detail (SCR-08), order guards O8–O13, timeline entries |
| 3 | Carrier status CSV import and status mapping | Import wizard (SCR-09, carrier-status kind), mapping editor, explicit re-evaluation of unmapped events |
| 4 | Event application and deduplication | FR-021 algorithm under a row lock: duplicate, unknown, out-of-order, illegal, same-state, reversal, lost and found |
| 5 | Exception rules and lifecycle | Rule catalogue, incident keys, E1–E11, notes, snooze, escalation (§3 D3) |
| 6 | SLA and calendar engine | Business-hours arithmetic in the IANA zone, holidays, due-soon and breach stamping, settings UI |
| 7 | Action Center and bulk actions | SCR-05 and SCR-06: tabs, counts, filters, cursor, drawer or full page, keyboard, bulk with per-item results |
| 8 | Outbox relay and jobs | `jobs`, `processed_events`, lease-based claiming, retries, dead jobs, sweeps (SLA, stuck, follow-up, auto-close), worker health, E-1 |
| 9 | Security, performance and E2E | Role and tenant matrix, scale fixture (5k orders / 3k shipments / ~12k events / 600 exceptions), Playwright journeys |
| 10 | Final review and documentation | Reports, traceability, ERD, API, threat model, risk and decision registers |

## 3. Decisions for the owner

| # | Topic | Recommendation | Alternative |
|---|---|---|---|
| D1 | **DR-010 carrier integration** | CSV-first. Carrier accounts have `adapter_mode` of `CSV` or `SIMULATED`; `LIVE` is blocked by a database check. The simulated Bosta adapter only reads **invented** fixture files labelled as invented, and makes no network calls. No real credentials. | CSV only, with no simulated adapter |
| D2 | **DR-020 calendar and SLA** | Africa/Cairo; Saturday–Thursday 10:00–18:00; Friday closed. S1 4 h, S2 8 h, S3 16 h, S4 40 h (business hours). Holidays are entered explicitly. OWNER can edit business hours, holidays and SLA hours per workspace in Settings. Edits apply only to newly computed due times. The clock keeps running in `WAITING_EXTERNAL`. | Fixed defaults with no settings screen in M3 |
| D3 | **F-31 escalation** | "Escalate" means raising severity. OWNER and OPS can do it, and FINANCE for COD exceptions. A reason is required and `escalated_at` is set. The due time becomes the earlier of the current due time and `created_at` + the new severity's hours, so escalation never extends a deadline. Lowering severity is not offered in MVP. | Remove escalation from MVP |
| D4 | Carrier rows with an unknown tracking number | Row error `TRACKING_NOT_FOUND`, not committed. Shipments are never created from status files. | Auto-create shipments, which needs an order link and is not recommended |
| D5 | Worker process and database role | A separate `worker` entry point in `apps/api`, same build. Local E2E can start it in-process. It uses the `ob_app` role in M3, which deviates from the separate `ob_worker` role in docs/06 §2; the split is deferred to M7 hardening. | Create `ob_worker` now |
| D6 | SUPPORT_AGENT contact reveal | Enable the approved scope: allowed only for orders linked to an active exception assigned to that agent. Audited, rate-limited. | Keep it off until M4 |
| D7 | Bulk "change state" | At most 100 items, each sent with its own `expectedVersion`. Supported actions: assign/unassign, snooze/unsnooze, start (E4), resolve (E7/E8) with one shared code and note, close (E9). Each item is checked separately and gets its own audit row. | Assign only |
| D8 | E-1 timeouts | API: `statement_timeout` 15 s, `lock_timeout` 5 s, `idle_in_transaction_session_timeout` 30 s. Worker: 60 s / 10 s / 60 s. All configurable. | Other values |
| D9 | Snooze | Reason required; snooze up to 14 days; allowed only on `OPEN`/`ASSIGNED` (spec). The SLA keeps running while snoozed. | Other limit |
| D10 | DR-015 validation interviews | NOT CONDUCTED. This does not block M3. Per the roadmap it remains a gate before M4/M5 and is reported in the M3 release readiness. | — |

No decision above changes an approved state machine, permission row or money rule.

## 4. Schema outline (one additive migration, plus SQL for constraints)

Tables follow docs/06 §4.3 and §4.6:
- `carrier_accounts`
- `status_mappings` (append-only)
- `shipments`
- `shipment_events` (append-only)
- `exceptions`
- `exception_actions` (append-only)
- `exception_number_counters`
- `jobs`
- `processed_events`
- `business_calendars`
- `business_holidays`
- `sla_policies`

There is no separate shipment status history table: manual transitions (S2, S5) are stored as `MANUAL` rows in `shipment_events`, so the event table is the complete history.

Rules applied:
- `ImportKind` already has `SHIPMENT_EVENTS` (created in M2); no enum change.
- Composite `(workspace_id, x_id)` foreign keys.
- Partial unique indexes: DB-02 tracking, DB-03 incident key, event key and fingerprint.
- Database check constraints on statuses and codes.
- Append-only triggers.
- No change to M1/M2 migration files.
- Upgrade test on an isolated copy holding fictional M2 data.

## 5. Acceptance (from docs/02, 03, 10, 17 and prompts/06)

**Tests named in the plan:** T-023 (CSV path), T-054, T-055, T-056, T-065 … T-071, all automated except the manual screen-reader part of T-056.

**Behaviour that must hold:**
- A delayed shipment opens one issue, and duplicate events do not add another.
- Out-of-order events never roll back a status; the raw event stays visible.
- Concurrent assignment and resolution cannot overwrite each other.
- Tenancy isolation; VIEWER makes no mutations.
- An unavailable source shows as `UNKNOWN` or stale, never as `DELIVERED`.
- E2E covers event ingest → Action Center → resolution → audit.
- Action Center p95 is measured.

Everything is reported with real counts. Anything not run is marked NOT RUN.

## 6. Main risks

| Risk | Mitigation |
|---|---|
| Size: M3 is the largest milestone so far (roadmap 12–22 days) | Progress log after every slice; slices committed separately |
| Business-hours arithmetic and DST bugs | Pure function with exhaustive unit tests against the IANA database; no fixed offsets |
| Worker races and double effects | `FOR UPDATE SKIP LOCKED` + leases + `processed_events` + effect keys, tested with parallel connections |
| Action Center query cost | Partial index matching the sort tuple; `EXPLAIN` on the scale fixture |
