# 17 — Milestone Roadmap (Implementation Plan)

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08). M1 has **not** started and starts only after explicit owner approval. |
| Date | 2026-11-08 |
| Effort unit | Person-days (PD) of focused engineering for **one developer working with AI assistance**. All ranges are DOCUMENTED HYPOTHESES (DR-012), not commitments. |
| Process per milestone (CLAUDE.md §3, §12) | plan → review → vertical slices → tests → measured report → owner approval → STOP |

## 1. Overview

```mermaid
flowchart LR
    M0["M0 Docs and decisions"] --> M1["M1 Foundation: auth, RBAC, tenancy, design system, CI"]
    M1 --> M2["M2 Orders: manual + CSV, list/detail/timeline"]
    M2 --> M3["M3 Shipments, exceptions, Action Center, SLA"]
    M3 --> G3{"DR-015 validation gate"}
    G3 --> M4["M4 Returns and exchanges"]
    G3 --> M5["M5 COD reconciliation"]
    M4 --> M6["M6 WooCommerce + worker + DLQ"]
    M5 --> M6
    M6 --> M7["M7 Hardening, QA, a11y, perf, recovery"]
    M7 --> M8["M8 Fictional demo, pilot prep, case study"]
```

| Milestone | Effort (PD) | Key dependency | Owner approval point |
|---|---|---|---|
| M0 | 2–4 (this doc set) | — | Approve docs + decisions |
| M1 | 12–20 | DR-002, DR-003, DR-017, DR-019, Git hosting | M1 report |
| M2 | 8–15 | M1 | M2 report |
| M3 | 12–22 | M2 | M3 report + DR-015 interview result |
| M4 | 8–14 | M2 (M3 for return shipments) | M4 report |
| M5 | 15–25 | M3; DR-015 validation gate; fee agreement model approval | M5 report |
| M6 | 12–22 | M2, jobs; local WooCommerce | M6 report + INT-WOO-V01 |
| M7 | 12–20 | M1–M6 | M7 report; hosting DR-018 |
| M8 | 5–10 | M7 | Demo go/no-go |
| **Total** | **86–152** | | |

Assumptions: no interruptions for provider negotiations; local tooling works; owner reviews within a few days per gate; scope fixed per [02 §2](02_REQUIREMENTS.md#2-release-scope-table-mvp--v11--v2). Risk R-010 tracks variance.

## 2. Milestones in detail

### M1 — Foundation
- **Slices:** (1) repo scaffold: npm workspaces, `apps/web`, `apps/api`, `packages/contracts`, `prisma`, lint/typecheck/test, CI; (2) register/login/logout/session + CSRF + headers; (3) workspace create + memberships + invitations + role change/remove; (4) permission middleware + route inventory + negative matrix harness; (5) audit log + viewer; (6) app shell + design tokens + SCR-01/02/03/19/21/22; (7) password reset; (8) ADR-0006 Prisma spike (partial indexes, triggers).
- **Schema:** users, sessions, password_resets, workspaces, memberships, invitations, audit_events, idempotency_keys, business_calendars, sla_policies. PostgreSQL ≥ 15 (DB-01 needs `NULLS NOT DISTINCT`).
- **API:** §3.1, §3.2 of [07](07_API_CONTRACTS.md).
- **Security:** SEC-001…SEC-008, SEC-011…SEC-013, SEC-019…SEC-021, SEC-024, SEC-025, SEC-027, SEC-033…SEC-035.
- **Tests:** T-033…T-037, T-039…T-041, T-043, T-053 (shell), T-060, T-075…T-078.
- **Exit criteria:** all listed tests green on real PostgreSQL in CI; tokens implemented with computed contrast; M1 report with commands/counts/SHA.
- **Risks:** R-012 (new dependencies), R-022.

### M2 — Orders
- **Slices:** manual order (DRAFT→CONFIRMED); order list with filters/pagination; order detail + timeline (orders only); CSV import wizard; PII mask/reveal; notes.
- **Schema:** customers, orders, order_items, order_status_history, order_revisions, import_batches, import_rows, mapping_profiles, notes, outbox_events (order transitions write outbox rows from M2; the relay and consumers arrive with the worker in M3).
- **Tests:** T-038, T-039, T-061…T-064, order state machine exhaustive tests.
- **Exit:** US-011…US-017 E2E; perf smoke on 5k orders list.

### M3 — Shipments, exceptions, Action Center
- **Slices:** carrier accounts + mappings; shipment create/link; carrier status CSV import with event algorithm; exception rules + incident keys; Action Center + detail drawer; SLA calendar; bulk assign.
- **Schema:** carrier_accounts, status_mappings, shipments, shipment_events, exceptions, exception_actions, jobs, processed_events (jobs infra needed for rules/sweeps; outbox relay starts here).
- **Tests:** T-023 (CSV path), T-054, T-055, T-056, T-065…T-071.
- **Exit:** US-018…US-027 E2E; Action Center p95 measured.

### M4 — Returns
- **Slices:** create return with caps; review; receive/inspect; resolution; cancel/reopen; policy settings.
- **Schema:** return_policies, returns, return_items, return_resolutions, return_events.
- **Tests:** T-045…T-052.
- **Exit:** US-028…US-033 E2E.

### M5 — COD reconciliation
- **Slices:** fee agreements; statement import/preview/commit; matching run; reconciliation workspace; decisions/adjustments; review/approve/finalize with SoD; export.
- **Schema:** fee_agreements, cod_statements, cod_statement_lines, reconciliation_runs, cod_allocations, cod_adjustments, cod_review_events, settlement view.
- **Tests:** T-001…T-020, T-063.
- **Exit:** all 16 vectors green; independent review of money logic scheduled (R-002).

### M6 — WooCommerce integration and worker hardening
- **Slices:** integration setup + SSRF guard + secret encryption; webhook receiver + inbox; inbox processor; backfill sync; jobs console; integration health.
- **Schema:** integrations, integration_secrets, webhook_inbox, sync_cursors.
- **Tests:** T-021…T-032; INT-WOO-V01 on local WooCommerce.
- **Exit:** Template E for WooCommerce filled with real observations from the local instance.

### M7 — Hardening and verification
- Overview dashboard with KPI definitions (FR-051), MFA (FR-010), retention jobs, anonymization (FR-054), security scans, image hardening, full browser matrix, manual a11y protocol, perf fixture T-073, staging setup (after DR-018), restore drill T-074, incident runbook, independent security/COD review if available.
- **Exit:** blockers HB-1…HB-7 cleared for demo scope.

### M8 — Demo, pilot preparation, case study
- Demo environment with guards (FR-053, T-072), daily reset, screenshots SS-01…SS-12 from running build, usability sessions with fictional data (Template F), case study filled with real evidence only, release passport (Template G).
- **Real-data pilot remains BLOCKED** until HB-8 and written approval.

## 3. Change-request workflow
1. Proposer fills Template H ([reference/10](reference/10_REPORT_AND_REVIEW_TEMPLATES.md)).
2. Impact analysis: requirements, states, API, schema, security, effort.
3. Owner decision APPROVED / REJECTED / DEFERRED recorded in [18_DECISION_REGISTER.md](18_DECISION_REGISTER.md).
4. Only after approval: update PRD, requirements, traceability, roadmap.

## 4. Provider-API-change workflow
See [08 §8](08_INTEGRATIONS.md#8-provider-api-change-workflow).

## 5. M1 work package (proposed, awaiting approval)

| # | Task | Output | Verification |
|---|---|---|---|
| 1 | Owner resolves M1-blocking decisions and commits M0 docs | **Done 2026-11-08**: DR-002, 003, 005, 017, 019, 022, 024–026 approved; DR-018 Git hosting = GitHub private | Decision log in [18](18_DECISION_REGISTER.md) |
| 2 | Select and pin currently supported versions (Node LTS, PostgreSQL, React, Vite, Express 5, Prisma, Zod, TanStack Query, Tailwind, Radix/shadcn, Vitest, Playwright) with source links and dates | New ADR "Version baseline" (next free ADR number) | Lockfile + ADR |
| 3 | Scaffold monorepo + CI | Repo structure per [05 §8](05_ARCHITECTURE.md#8-proposed-repository-layout) | CI green |
| 4 | Prisma/SQL constraints spike | Migration with partial index + append-only trigger | Test on real DB |
| 5 | Auth/session/CSRF slice | SCR-01, API §3.1 | T-036, T-043 |
| 6 | Workspace/membership/invitation slice | SCR-03, SCR-19 | T-035, T-037 |
| 7 | Permission middleware + negative matrix | route inventory | T-033, T-034 |
| 8 | Audit slice | SCR-21 | T-041 |
| 9 | Design tokens + shell + system states | SCR-22 | T-053, T-060 |
| 10 | M1 report | `docs/milestones/M1_REPORT.md` | Template A |

**M1 gate:** document set and M1 decisions approved on 2026-11-08. **Remaining:** the owner's explicit authorization to start M1 (not yet given). Until then: no application code, no dependency installation.
