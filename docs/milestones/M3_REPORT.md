# Milestone M3 — Shipments, carrier events, exceptions and Action Center

| | |
|---|---|
| Date | 2026-11-10, Africa/Cairo |
| Authorization | "ORDERBRIDGE — M3 MASTER EXECUTION PROMPT" (owner, 2026-11-09), re-issued as "M3 COMPLETE EXECUTION" (2026-11-10) |
| Branch | `feature/m3-shipments-exceptions` from `main` `2b04f41` (M2 merge, CI run 42587954872 green). **Not pushed** |
| Plan, decisions | [M3_PLAN.md](M3_PLAN.md); D1–D10 approved 2026-11-09 (docs/18 DR-010, DR-020, DR-037…DR-044); DR-045…DR-048 APPROVED 2026-11-11 (§7) |
| Machine | i7-13650HX (20 logical processors), 15.7 GB RAM, Windows 11 Home, Node v24.19.0, PostgreSQL 18.6 in Docker (`orderbridge-db-1`), Chromium bundled with Playwright 1.64.1 |
| Companions | [M3_FINAL_REVIEW.md](M3_FINAL_REVIEW.md), [M3_RELEASE_READINESS.md](M3_RELEASE_READINESS.md), [M3_PROGRESS.md](M3_PROGRESS.md) |

Status words (CLAUDE.md §11): PASS = criterion met with the evidence named; PARTIAL; FAIL; BLOCKED; NOT TESTED; DEFERRED (out of M3 by the approved plan). All evidence is **local**; GitHub CI has not run on this branch.

## 1. Acceptance criteria

### Stories and requirements (US-018 … US-027, FR-018 … FR-028, FR-050)

| Requirement | Evidence | Status |
|---|---|---|
| FR-018 / US-018 create or link shipments; tracking unique per workspace + carrier account; several shipments per order | `shipments.int.test.ts` "scopes tracking numbers…" (T-065: same number in another carrier or workspace allowed, duplicate active refused, normalization); E2E adds a shipment through the order screen | PASS |
| FR-019 / US-019 carrier status CSV import: upload → carrier → encoding and mapping → preview → commit → results | `shipments.int.test.ts` T-023 path, same file twice → 409 `DUPLICATE`, all-duplicate file → 422 `NOTHING_TO_IMPORT`; hostile-file test (§4); E2E `action-center.e2e.ts` drives the wizard | PASS |
| FR-020 / US-020 versioned status mapping, unknown codes, explicit re-evaluation | Mapping versions with stale 409; unmapped codes stored as `UNKNOWN` with raw code; "re-evaluates only on request" test; new `statusMapping.test.tsx` (saved-version confirmation, F-7) | PASS |
| FR-021 event algorithm: lock, dedupe, order, ignore stale without loss, legal transitions only, reasons, audit/outbox, exceptions | `m3-domain.test.ts` `decideEvent` cases (old `IN_TRANSIT` after `DELIVERED`, duplicate, same-state, illegal newer, conflicting terminal, `UNKNOWN`, sequence beats time, reversal); `shipments.int.test.ts` T-068 (reversal → S4 + `DELIVERY_REVERSED`, RTO, ordering conflict for review) | PASS |
| FR-022 / US-021 rules with deterministic incident keys; one active exception per key | Partial unique index on incident key; "opens one exception per code…", "one active exception per incident key" tests; worker re-check (DR-039) | PASS |
| FR-023 / US-022 manual exceptions ("unreachable", "address issue" as `MANUAL`) | Action Center list test creates manual issues; web create dialog | PASS |
| FR-024 / US-023 Action Center: tabs with counts, ordering (breached, severity, due, created, id), filter-bound cursor | `exceptions.int.test.ts` "orders deterministically, pages with a filter-bound cursor and counts every tab" (`CURSOR_FILTER_MISMATCH`); scale walk of every page without gaps or repeats (§5) | PASS |
| FR-025 / US-024 assign, reassign, self-claim; concurrent claims | T-070: two concurrent claims → one 200, one 409 `ALREADY_CLAIMED`; UI names who holds it (F-5) | PASS |
| FR-026 / US-025 lifecycle E1–E11, notes, snooze ≤ 14 days, escalate up only, reopen ≤ 30 days | `exceptions.int.test.ts` T-069 lifecycle and "breach permanent, escalates upwards, snooze ≤ 14 days"; unit permission cases | PASS |
| FR-027 / US-026 SLA in business hours: Africa/Cairo, Sat–Thu 10–18, Friday closed, holidays, DST, due soon ≤ 2 business hours, permanent breach | `m3-domain.test.ts` T-071 (Friday, before opening, spring and autumn 2026 DST, holiday, due-soon across closures, stuck days, all-closed fallback); breach stamped once and kept after resolve; DB trigger refuses clearing it | PASS |
| FR-028 / US-027 bulk ≤ 100 with per-item results | Bulk test: per-item `VERSION_CONFLICT`, `DUPLICATE`, `NOT_FOUND`, > 100 → 422; web bulk resolve/close test | PASS |
| FR-050 carrier adapter seam: CSV + simulated Bosta (invented layout) | `carrier-adapters.test.ts` (8), "imports an INVENTED fixed-layout file for a SIMULATED carrier…" | PASS (simulated only; no real provider format is claimed) |

### M2 → M3 integration

| Item | Evidence | Status |
|---|---|---|
| O8 cancels pre-handover shipments with the order, one transaction | "O8 cancels pre-handover shipments…" | PASS |
| O9 → `CANCEL_REQUESTED` + `CANCEL_AFTER_HANDOVER`; O11 withdraws; O10/O12/O13 guards | T-067 test; "O10 needs no reason once every shipment is returned; O12 and O13 follow the shipments" | PASS (no automatic O12/O13: DR-046) |
| Order filters "has open exception" and carrier | "filters by open exception and carrier…" | PASS |
| Timeline entries for shipment events and exception actions, scoped by role | same test | PASS |
| SUPPORT_AGENT scoped contact reveal (D6) | "reveals only while an active exception on the order is assigned to the agent" | PASS |

### Supporting work

| Item | Evidence | Status |
|---|---|---|
| Business calendar and SLA settings (OWNER edits, others read) | "lets the owner change hours and SLA hours; others read only"; `businessHours.test.tsx` | PASS |
| Jobs, leases, retries, DEAD, relay, idempotent consumers | `worker.int.test.ts` 4 tests | PASS |
| Sweeps: SLA breach, follow-up, stuck in transit, auto-close | Unit and integration tests above; stuck rule re-check (DR-039) | PASS |
| E-1 statement, lock and idle-in-transaction timeouts (DR-042) | `m3-domain.test.ts` "renders the PostgreSQL session options"; "refuses an in-process worker in production" | PASS (not load-tested) |
| Member removal / role change returns issues to the queue (BS-15) | "unassigns through the outbox…" | PASS |

### Tests named in the plan

| Test | Status |
|---|---|
| T-023 CSV path (duplicate and out-of-order events) | PASS (API and UI) |
| T-054 Action Center keyboard path | PASS (E2E, §5) |
| T-055 focus management (drawer trap, Esc returns focus, dialog focus) | PASS (E2E) |
| T-056 announcements | PASS for roles and text of live regions (E2E); **NOT TESTED** what a screen reader speaks (manual) |
| T-065 … T-071 | PASS (T-068 "COD allocations flagged" is M5: NOT APPLICABLE) |
| T-073 performance fixture | PASS locally (§5); not on CI |

## 2. Implemented

- **API modules** (`apps/api/src/modules`): `shipments` (carriers, mappings, shipments, event import, adapters, FR-021 apply, re-evaluation), `exceptions` (rules, lifecycle, SLA and calendar, Action Center list and counts, bulk), `jobs` (queue, outbox relay, consumers), plus order, customer and workspace integration. Separate worker entry point (`apps/api/src/worker`), same build (D5).
- **Web** (`apps/web/src/pages`): Action Center list and detail (drawer ≥ 1024 px, page below), keyboard map and `?` dialog, bulk bar; shipments list; carriers and status-code editor; carrier-status import wizard; order shipments panel; Settings → Business hours and SLA.
- **Database:** one additive migration `20261110090000_m3_shipments_exceptions` (12 tables, composite FKs, partial unique indexes, checks, append-only and guard triggers). M1/M2 migrations unchanged.
- **Dev:** `npm run dev` starts API, worker and web.

## 3. Endpoints

61 paths / 70 operations in the route inventory and OpenAPI (M2: 34 / 38). As built: [07 §3.3.3](../07_API_CONTRACTS.md). Deviations from the planned contract are recorded as DR-047 (APPROVED 2026-11-11).

## 4. Security

See [09 §11](../09_SECURITY_THREAT_MODEL.md). All rows TESTED except worker-log PII (PARTIAL: no log-capture test for M3 routes) and webhooks (not applicable until M6). Negative tests run against real PostgreSQL: cross-workspace 404s, route inventory permissions, VIEWER makes no mutations, FINANCE COD-only, database refuses history edits without the API, hostile carrier files at the route.

## 5. Actual test and gate results (local only)

### 5.1 Gates

Run 2026-11-11 08:41–08:46 (Africa/Cairo) on `d53788a3c1900b17b8b480fb29b29eb793a8732b`, one gate after another (integration and E2E never overlap), on the machine in the header. Docker PostgreSQL 18.6, databases `orderbridge_test` and `orderbridge_shadow`. Uncommitted at the time: documentation only.

| Gate | Command | Result |
|---|---|---|
| Format | `npm run format:check` | PASS |
| Lint | `npm run lint` (`eslint . --max-warnings=0`) | PASS, 0 warnings |
| Typecheck | `npm run typecheck` (contracts, API, web) | PASS |
| Unit | `npm run test:unit` | PASS — scripts 5/5 (node:test), contracts 5/5 (1 file), API 124/124 (8 files), web 74/74 (9 files); 0 failed, 0 skipped |
| Integration (real PostgreSQL) | `npm run test:integration` | PASS — 135 passed, 1 skipped (14 files; the skipped file is the opt-in scale fixture, run separately in §5.2), 0 failed, 57.6 s |
| OpenAPI drift | `npm run openapi:check` | PASS — 61 paths / 70 operations |
| Secret scan | `npm run security:secrets` | PASS — 270 files, no findings |
| Dependency review | `npm run security:deps-reviewed` | PASS — 51 direct dependencies, pinned and reviewed |
| Vulnerability audit | `npm run security:audit` (`--audit-level=high`) | PASS — 0 high or critical; 10 moderate in the dev-only ESLint chain (R-012, unchanged) |
| Build | `npm run build` | PASS |
| Bundle budget | `npm run check:bundle` | PASS — initial JS 526.6 KiB raw / 164.7 KiB gzip of 560 KiB (R-031) |
| E2E | `npm run test:e2e` (Playwright 1.64.1, bundled Chromium) | PASS — 26 passed, 3 skipped (opt-in screenshot specs), 0 failed, 1.8 min |

Opt-in runs on the same code: scale fixture (§5.2) PASS; M3 screenshot capture (§6) PASS. GitHub CI: **NOT RUN** (branch not pushed).

### 5.2 Performance (indicative, local, not a benchmark)

Command: `M3_SCALE=1 M3_SCALE_REPORT=<file> npx vitest run --project integration test/integration/scale-m3.int.test.ts` (in `apps/api`), 2026-11-11, on the machine in the header, against `orderbridge_test`, code as in commit `d53788a`. Built through the real write paths (order CSV import, shipment API, carrier-status CSV import, outbox → rules worker). Fictional data only. **Not run on CI** (25-minute job limit).

| Fixture | Measured workspace | Neighbour workspace (another owner, same tables) |
|---|---|---|
| Orders | 5,000 | 1,000 |
| Shipments | 3,000 | 300 |
| Carrier events | 12,000 | 1,200 |
| Exceptions raised by the worker | 600 | 60 |

| Measurement | Result | Target | Status |
|---|---|---|---|
| Action Center first page, every view (113 requests, includes a full cursor walk) | p50 17 ms, **p95 58 ms**, max 85 ms | p95 ≤ 1,000 ms | PASS |
| Per view p95 | All 55, Mine 17, Unassigned 54, Breached 13, Snoozed 11, cursor walk 85 ms | — | — |
| Cursor walk over all 600 issues | every issue exactly once, no gaps or repeats, order matches the approved priority | exact | PASS |
| Tenancy at volume | neither Action Center lists the other's issues; neighbour counts are its own (60); cross-workspace read → 404 | exact | PASS |
| Building the fixture | orders 7.1 s, shipments 18.3 s, carrier events 50.8 s (13,200 events via the import route) | indicative | — |
| Worker drain (relay + rules, both workspaces) | 98.7 s for 13,200 events ≈ 134 events/s; no job left `DEAD` | indicative | — |
| Query plan, Action Center first page | sequential scan + top-N heapsort on 660 rows, 0.29 ms execution; the partial index is not chosen at this size (F-12) | — | noted |

Not measured: memory use, SLA sweep duration in isolation, the shipments list against NFR-001 (p95 ≤ 500 ms), and a worker crash at volume (crash recovery is covered by `worker.int.test.ts`, not at scale). These numbers come from one local machine and are indicative, not a benchmark.

## 6. Journeys verified in a real browser

Playwright 1.64.1, Chromium bundled with Playwright, against the built app and API on the test database with the worker in process (`e2e/support/server.mjs`). Full results in §5.1.

| Journey | Spec | What it proves |
|---|---|---|
| Carrier status file → issue (T-023 UI path) | `action-center.e2e.ts` | Add carrier and status codes, add a shipment on an order, import PICKED → OFD → FAILED through the wizard, the worker raises "Delivery failed" and the Action Center lists it; axe clean on each screen |
| Keyboard-only triage (T-054, T-055, T-056) | `action-center.e2e.ts` | j/k/Enter, the title takes focus when the issue loads, Tab stays in the drawer, Esc returns focus to the row; claim, start and resolve announced in `role=status` regions; the resolved issue leaves "All open" |
| Below 1024 px | `action-center.e2e.ts` | `?` opens a labelled shortcut dialog; an issue opens as its own page with a focused `<h1>`; no horizontal overflow at 390 px; axe clean |
| M1 and M2 journeys | `auth`, `a11y`, `keyboard-m2`, `orders` specs | Unchanged behaviour apart from the new landing (onboarding → Team, workspace index → Action Center) |
| Evidence screenshots | `screenshots-m3.e2e.ts` (opt-in) | 12 screens at 1440 and 390 px in [m3-screenshots/](m3-screenshots/), reviewed in M3_FINAL_REVIEW §3.1 |

Not covered in a browser: a manual screen-reader pass (T-056 manual part), manual RTL review, real browser zoom, slow or offline network, browsers other than Chromium.

## 7. Deviations and decisions taken while building

- **APPROVED by the owner on 2026-11-11** (docs/18): DR-045 Action Center navigation (deep link `/w/{ws}/action-center/{id}`, default tab "All open", `/` focuses the first filter, every role lands on the Action Center); DR-046 no automatic O12/O13 and RESOLVED blocks O13; DR-047 read access widened (`GET carrier-accounts` with `order.read`, `GET sla-policies` with `workspace.read`); DR-048 relay re-delivery and set-based relay.
- F-22 decided 2026-11-11: the shipments column and the order shipment panel are labelled "Last update received" (receipt time of the newest imported event, as stored in `last_event_at`); the carrier's own event time is not shown in M3.
- Timeline channel for adapter and re-evaluation entries is `MANUAL`; `eventSource` is authoritative.
- Phone search stays OWNER/OPS; the SUPPORT scoped right covers reveal only.
- A support agent cannot resolve from ASSIGNED (E8 is OWNER/OPS `FALSE_POSITIVE` only): 409 `ILLEGAL_TRANSITION` with the allowed commands, not 403.
- Worker uses the `ob_app` role in M3 (D5); the separate `ob_worker` role is deferred to M7.

## 8. Open items

See [M3_FINAL_REVIEW.md](M3_FINAL_REVIEW.md) §5 and [M3_RELEASE_READINESS.md](M3_RELEASE_READINESS.md).
