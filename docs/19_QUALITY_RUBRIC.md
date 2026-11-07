# 19 — Quality Rubric and Definition of Done

| Field | Value |
|---|---|
| Status | **PROPOSED** (M0) — adopted from [reference/07](reference/07_QUALITY_SCORECARD_AND_RELEASE_GATES.md); OrderBridge-specific evidence mapping added |
| Date | 2026-11-08 |
| Use | M0 (planned), M1–M8 (provisional partial), final (assessed). Target ≥ 85, stretch ≥ 89. **A score never overrides a blocker** ([13 §1](13_RELEASE_CHECKLIST.md#1-hard-blockers--automatic-no-go-for-real-customer-data)). |

## 1. Categories and the proof each point needs

| Category | Max | Evidence that earns credit in this project | Primary IDs |
|---|---:|---|---|
| Functional & workflow completeness | 20 | US-001…US-048 acceptance scenarios executed E2E per role; empty/error/permission states; state machines consistent across UI/API/DB; KPI definitions match [01 §9](01_PRODUCT_PRD.md#9-success-metrics-kpis) | FR-001…FR-054 |
| Backend & database integrity | 15 | DB-01…DB-13 constraints present and tested; race tests; keyset pagination; integer money | T-013, T-018, T-020, T-041, T-045, T-046, T-070 |
| Integrations & sync reliability | 15 | HMAC verification, inbox/outbox, dedup, out-of-order, backfill, DLQ console, local WooCommerce test documented with version; carrier marked SIMULATED | T-021…T-032, Template E |
| Security & privacy | 15 | SEC-001…SEC-040 implemented or explicitly DEFERRED with decision; T-033/T-034 cover route inventory; scans reviewed; retention jobs | SEC-*, T-033…T-044 |
| UI/UX & accessibility | 15 | Design system implemented with tokens; SCR-01…SCR-22 states; axe + manual SR sample; 12 screenshot cases; usability sessions (or NOT RUN) | T-053…T-060, SS-01…SS-12 |
| QA & performance | 10 | CI repeatability; three browser engines; perf fixture results with machine spec; flake tracking | T-073 |
| DevOps & recovery | 5 | Reproducible local + staging; health/logs/alerts; isolated restore drill; rollback rehearsal | T-074 |
| Documentation & portfolio | 5 | Docs current with traceability CSV; honest README and case study; real screenshots | this doc set |
| **Total** | **100** | | |

Anchors per category: 0–29% incomplete/deceptive · 30–59% partial/happy-path · 60–79% main paths with gaps · 80–89% strong verified · 90–100% comprehensive independent evidence within stated scope.

## 2. M0 provisional assessment

Only the documentation category can receive any credit at M0, and only for planning quality — not implementation.

| Category | M0 score | Reason |
|---|---:|---|
| Functional | 0 / 20 | Nothing implemented |
| Backend & DB | 0 / 15 | Nothing implemented |
| Integrations | 0 / 15 | Nothing implemented |
| Security | 0 / 15 | Threat model only (planning) |
| UI/UX | 0 / 15 | Spec and proposal only |
| QA & performance | 0 / 10 | No tests |
| DevOps | 0 / 5 | No environment |
| Documentation | not self-scored | Owner or independent reviewer should score the M0 doc set; self-assessment would not be independent |
| **Total** | **0 / 100 (implementation)** | Expected at M0 |

## 3. Definition of DONE (any feature)

All must hold (reference/07):
1. Requirement ID and acceptance criteria agreed; state and error semantics documented.
2. Observable UI/API result with loading/empty/validation/permission/error states.
3. Backend authorization and tenant scoping enforced.
4. DB constraints and transactions correct under retries/concurrency.
5. Success path + meaningful failure cases tested (unit, real DB, API, E2E as appropriate).
6. Lint, types, tests, build run on the exact reviewed revision.
7. Docs, contracts and traceability updated; evidence captured without secrets.
8. No known unresolved P0/P1 defect; deferrals listed with reason and owner.
9. Owner accepted the milestone.

## 4. Status vocabulary

`PLANNED` · `IMPLEMENTED` · `TESTED` · `DONE` · `PARTIAL` · `BLOCKED` · `FAILED` · `NOT RUN` · `DEFERRED` — definitions as in reference/07. Claims of PASSED require command, environment, SHA and counts.

## 5. STOP gates between milestones

| Gate | Condition to proceed | Approver |
|---|---|---|
| G0 → M1 | M0 docs approved; decisions DR-001…DR-023 resolved or explicitly deferred; commit of M0 docs by owner | Owner |
| G1 → M2 | M1 report: auth/RBAC/tenancy tests green on real DB; CI green; design tokens implemented | Owner |
| G3 → M4 | DR-015 validation gate (interviews) result reviewed | Owner |
| G5 → M6 | All financial tests green; independent COD logic review planned | Owner |
| G6 → M7 | INT-WOO-V01 complete on local WooCommerce | Owner |
| G7 → M8 | Hard blockers HB-1…HB-7 cleared for demo scope; HB-8 required before any real data | Owner |
| Pilot with real data | All HB-1…HB-8 cleared + written approval | Owner |
