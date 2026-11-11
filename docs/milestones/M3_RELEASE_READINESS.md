# M3 release readiness: push, pull request and merge

| | |
|---|---|
| Date | 2026-11-11, Africa/Cairo |
| Author | Claude Code (implementer). **Self-assessment**, not an independent audit. No score or rating is given |
| Authorization | "ORDERBRIDGE — M3 MASTER EXECUTION PROMPT" (2026-11-09), re-issued as "M3 COMPLETE EXECUTION" and "M3 SMART RESUME & COMPLETE" (owner) |
| Companions | [M3_REPORT.md](M3_REPORT.md) (acceptance and evidence), [M3_FINAL_REVIEW.md](M3_FINAL_REVIEW.md) (findings), [M3_PROGRESS.md](M3_PROGRESS.md) |

The project is **not production-ready**. This document covers only pushing the M3 branch, opening its pull request, and the later merge decision. Nothing is deployed.

## 1. Branch and commits

- Branch `feature/m3-shipments-exceptions`, from `main` `2b04f41` (M2 merge; `main` CI run 42587954872 green). Pushed 2026-11-11; [PR #3](https://github.com/MohamedFawzy2004/orderbridge/pull/3).
- 21 commits `2f03cc8..d53788a` plus the documentation commit that adds this file. Code evaluated here: `d53788a`.
- One additive migration: `20261110090000_m3_shipments_exceptions`. M1/M2 migrations unchanged.
- Separate branch `docs/m2-merge-record` (`64d76bb`, docs only: records the M2 merge and `main` CI) is pushed; no PR. Its README status line conflicts with the M3 README line; whichever merges second keeps the M3 wording.

## 2. Decisions

| Decision | Status |
|---|---|
| D1–D10 (DR-010 CSV-first + simulated Bosta, DR-020 business hours and SLA, F-31 escalation, DR-037…DR-044) | **APPROVED** 2026-11-09 |
| DR-045 Action Center navigation (deep link inside the Action Center, default tab "All open", `/` focuses the first filter, every role lands on the Action Center) | **APPROVED** 2026-11-11 |
| DR-046 no automatic O12/O13; RESOLVED exceptions block O13 | **APPROVED** 2026-11-11 |
| DR-047 read access widened (`GET carrier-accounts` with `order.read`, `GET sla-policies` with `workspace.read`) | **APPROVED** 2026-11-11 |
| DR-048 set-based outbox relay; a relayed row is never re-delivered | **APPROVED** 2026-11-11 |
| F-22 "Last event" column showed receipt time | **DECIDED** 2026-11-11: renamed "Last update received"; fixed |

## 3. Scope check

- US-018…US-027 and FR-018…FR-028 plus FR-050: implemented and tested (M3_REPORT §1). The carrier adapters are CSV and a **simulated** Bosta layout that is invented; no real provider format or status mapping is claimed.
- Not in this branch: returns (M4), COD reconciliation (M5), WooCommerce or any live carrier (M6), payments, deploy. The database refuses a `LIVE` carrier adapter mode.
- "Unreachable" and "address issue" are `MANUAL` exceptions, not new rule types.

## 4. Security

docs/09 §11 has the M3 delta. Negative tests run against real PostgreSQL: cross-workspace 404s, the route inventory with a permission per operation (61 paths / 70 operations), VIEWER makes no mutations, FINANCE sees COD issues only, SUPPORT_AGENT contact reveal only while assigned, the database refuses history edits without the API, hostile carrier status files at the import route, UUID-only idempotency keys (server, and now the web client too, F-16). Secret scan and dependency review: §5.

Open: worker-log PII has no log-capture test for M3 routes (F-15, PARTIAL); webhooks not applicable until M6.

## 5. Test evidence (local)

All on `d53788a`, 2026-11-11, local (full table: M3_REPORT §5.1):

| Gate | Result |
|---|---|
| Format, lint (0 warnings), typecheck | PASS |
| Unit | 208/208 (scripts 5, contracts 5, API 124, web 74) |
| Integration, real PostgreSQL 18.6 | 135 passed, 1 skipped (opt-in scale fixture, run separately: PASS) |
| E2E, Playwright + Chromium | 26 passed, 3 skipped (opt-in screenshot specs), 0 failed |
| OpenAPI drift | PASS, 61 paths / 70 operations |
| Secret scan / dependency review / audit | no findings / 51 reviewed / 0 high or critical (10 moderate, dev-only, R-012) |
| Build / bundle | PASS / 526.6 of 560 KiB |

A skipped test is not counted as passed. None of this is CI evidence (§9).

## 6. Browser and accessibility limits

Automated: axe on every M3 screen in the journeys, keyboard-only triage, focus management, live-region roles and text, 390 px layouts without horizontal overflow (M3_REPORT §6). **Not tested:** what a screen reader actually speaks (T-056 manual part), manual RTL review, real browser zoom, slow or offline network, browsers other than Chromium. Impeccable was not run (tooling decision A-1).

## 7. Migrations

Upgrade check with fictional M1/M2 data in a new isolated database (`orderbridge_m3_upgrade_check`): M3 applied in 523 ms, all 19 M1/M2 row counts unchanged, 12 new tables. Schema drift: only the 6 hand-written FKs outside the Prisma model (ADR-0006). No down migration (forward-only, as M1/M2).

## 8. Performance

Scale fixture (local, not CI): Action Center p95 **58 ms** over 113 requests against 5,000 orders / 3,000 shipments / 12,000 events / 600 issues plus a neighbouring workspace; target ≤ 1,000 ms. Worker ~134 events/s. Details and what was not measured: M3_REPORT §5.2.

## 9. CI status

`56b59ac`: GitHub Actions run 42975109043 **PASS**. The F-22/decision commit that follows needs its own CI run before merge; a green local run is not CI evidence.

## 10. Outstanding debt (tracked separately)

| Item | Status |
|---|---|
| E-1 DB statement, lock and idle-in-transaction timeouts | **Reduced** (DR-042, per role); not load-tested |
| E-2 in-memory sign-in throttle | **Open** (pre-staging) |
| E-3 CSP `'unsafe-inline'` styles | **Open** (pre-staging) |
| E-4 email failure after registration (durable delivery) | **Open** (pre-staging) |
| R-026 no retention purge for import files and raw rows (now also carrier-status files) | **Open** (before any real data) |
| R-029 worker throughput (~134 events/s) | Open, re-measure before M6 |
| R-031 initial JS 526.4 of 560 KiB budget | Open |
| F-12 Action Center index unused at fixture size; F-15 worker-log PII test; F-20 raw evidence keys in the issue detail | Open (M3_FINAL_REVIEW §1) |
| Scratch databases `orderbridge_m2_upgrade_check`, `orderbridge_m2_mp_upgrade_check`, `orderbridge_m3_upgrade_check` (fictional data) | Left in the local container until the owner says to drop them |

## 11. Push and open the pull request: GO / NO-GO

**GO, subject to owner approval.** All local gates pass on `d53788a` (§5), no open finding is a security, tenancy, money or data-loss defect, and no P0/P1 defect is known. Pushing needs the owner's explicit approval (CLAUDE.md §12).

## 12. Merge the pull request: GO / NO-GO

**Pending one owner approval.** DR-045…DR-048 approved and F-22 fixed on 2026-11-11. Remaining conditions: GitHub CI green on the final pushed SHA; owner merge approval. Merging is the owner's action; it is not automatic.

## 13. Start M4: GO / NO-GO

**NO-GO.** M4 needs M3 merged, a separate owner authorization, and the DR-015 validation gate: 5 merchant interviews, NOT CONDUCTED (DR-044 let M3 proceed without them; they remain a gate before M4/M5).
