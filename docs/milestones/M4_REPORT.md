# Milestone M4 — Returns, exchanges and refund decisions

| | |
|---|---|
| Date | 2026-11-11, Africa/Cairo |
| Authorization | "ORDERBRIDGE — M4 COMPLETE EXECUTION" (owner, 2026-11-11), re-issued as "M4 EXECUTE, FINISH & VERIFY" (2026-11-11) |
| Branch | `feature/m4-returns` from `main` `213facf` (M3 merge, CI run 42980344966 green). Pushed 2026-11-11; pull request MohamedFawzy2004/orderbridge#4 |
| Plan, decisions | [M4_PLAN.md](M4_PLAN.md); DR-007, DR-008, DR-049 (DR-015 deferred for the portfolio build), DR-050 approved 2026-11-11; DR-051 (as-built details) approved 2026-11-11 with the merge |
| Machine | i7-13650HX (20 logical processors), 15.7 GB RAM, Windows 11 Home, Node v24.19.0, PostgreSQL 18.6 in Docker (`orderbridge-db-1`), Chromium bundled with Playwright 1.64.1 |
| Companions | [M4_FINAL_REVIEW.md](M4_FINAL_REVIEW.md), [M4_RELEASE_READINESS.md](M4_RELEASE_READINESS.md), [M4_PROGRESS.md](M4_PROGRESS.md) |

Status words (CLAUDE.md §11): PASS = criterion met with the evidence named; PARTIAL; FAIL; BLOCKED; NOT TESTED; DEFERRED (out of M4 by an approved decision). Evidence in §1–§6 is local; GitHub CI on the pushed branch is in §5.4. Fictional data only; no money moves anywhere in M4.

## 1. Acceptance criteria

### Stories and requirements (US-028 … US-033, FR-029 … FR-036)

| Requirement | Evidence | Status |
|---|---|---|
| FR-029 / US-028 return request from a delivered order: items, partial quantities, reason codes (`OTHER` needs a note), several returns per order | `returns.int.test.ts` lifecycle, "applies the merchant window, refuses OTHER without a note and duplicate lines"; web "sends only the chosen lines…"; E2E journey 1 and 2 | PASS |
| FR-029 delivery basis (DR-050): returnable once one outbound shipment is `DELIVERED` and none is still moving; OWNER/OPS override with a reason | "needs delivery evidence or a manager override with a reason"; `m4-domain.test.ts` delivery basis; web override test | PASS |
| FR-030 / T-045, T-046 remaining quantity under concurrency; DB-04 | T-045 (state before any return, after 1 held, after all held); T-046 three concurrent requests → one 201; DB-04 bypass test; T-049 reopen re-check | PASS |
| FR-031 / US-029 approve, or reject with a reason code; FINANCE cannot approve | Lifecycle (FINANCE/VIEWER/SUPPORT approve → 403); web reject needs a code; `m4-domain.test.ts` role matrix | PASS |
| FR-032 / US-030 return shipment or drop-off; `RETURN_IN_TRANSIT` | "a linked return shipment moves the return to RETURN_IN_TRANSIT when the carrier picks it up" (worker consumer); E2E drop-off receipt | PASS (in transit only via a linked shipment: DR-051 c) |
| FR-033 / T-047 receipt per item, partial allowed, never above approved; inspection SELLABLE / DAMAGED / WRONG_ITEM / MISSING | T-047; "marks an item that never arrived as MISSING and refuses SELLABLE for it"; web receipt cap; DB checks | PASS |
| FR-034 / T-048, T-051, T-052 resolution: REFUND_DECISION / EXCHANGE_INSTRUCTION / STORE_CREDIT_NOTE / NO_ACTION; exact caps; no money movement | T-048 (item cap, shipping cap across returns), T-051 (inspection guard), T-052 (exchange creates no order or payment; revisions supersede); web cap and "no money moved" tests; E2E 427.51 refused, 427.50 saved | PASS. T-010 (COD adjustment) is M5: **NOT APPLICABLE** (no COD allocation exists) |
| FR-035 / T-049, T-050 cancel and reopen with reasons; no cancel after receipt; reopen re-checks caps; earlier decisions kept | T-049, T-050; "SUPPORT cancels only returns they created"; `m4-domain.test.ts` R10/R11/R12 | PASS |
| FR-036 / US-033 merchant policy: window days, inspection required; OWNER edits, all read; never presented as legal rights | "policy: everyone reads it, only OWNER changes it, with optimistic versions"; web read-only and OWNER save tests; E2E policy save | PASS |

### Integration with M1–M3

| Item | Evidence | Status |
|---|---|---|
| Order detail: Returns panel, "Start a return"; timeline `RETURN` entries | E2E journey 1 ("RT-1001: Closed" in panel and timeline); orders web test | PASS |
| O13: no manual order close while a return is open | "O13: an order cannot be closed while a return on it is open" | PASS |
| `RETURN_OVERDUE` issue 10 days after approval, auto-resolved when the return moves on | "opens RETURN_OVERDUE 10 days after approval and resolves it once…" | PASS |
| Shipment status never changed by a return | Consumer only reads shipments; no shipment write in the returns module (code review) | PASS (by construction) |
| Audit and outbox for every command; history append-only | Lifecycle test (audit actions, outbox `moneyMoved: false`); DB-08 tamper test | PASS |

### Tests named in the plan

| Test | Status |
|---|---|
| T-045 … T-052 | PASS (API, real PostgreSQL) |
| E2E: order → delivered → request → approve → receive → inspect → decision → close | PASS (`returns.e2e.ts` journey 1) |
| E2E invalid and conflicting flows (over-quantity, over-cap, inspection gate, OTHER without note, API over-allocation 422, stale screen 409) | PASS (journeys 1 and 2) |

## 2. Implemented

- **API** (`apps/api/src/modules/returns`): pure rules (`state.ts`), service with row locks and one transaction per command (`service.ts`), 11 routes, worker consumer `returns.shipment_progress`, `RETURN_OVERDUE` rule and sweep in `exceptions`.
- **Web** (`apps/web/src/pages/returns`): Returns list with tabs, counts, filters, search and load more; create flow from an order; return detail with "What to do next", items, decision section with caps and earlier decisions, notes, history; dialogs for reject, cancel, reopen, link shipment, receipt, inspection and decision; Settings → Returns policy; order Returns panel.
- **Database:** one additive migration `20261111090000_m4_returns` (6 tables, 3 enums, checks, DB-04 trigger, append-only guards, grants). M1–M3 migrations unchanged.

## 3. Endpoints

71 paths / 81 operations (M3: 61 / 70). As built: [07 §3.6.1](../07_API_CONTRACTS.md).

## 4. Security

[09 §12](../09_SECURITY_THREAT_MODEL.md): every row TESTED against real PostgreSQL. Negative tests: cross-workspace 404, route inventory with one permission per operation, FINANCE/VIEWER/SUPPORT limits, stale versions, over-allocation races, history tampering as the runtime and migration roles, contact details masked for every role.

## 5. Actual test and gate results (local, then CI in §5.4)

### 5.1 Gates

Run one gate after another (integration and E2E never overlap, never with the scale fixture), on the machine in the header. The table below is the run on `690aa4e`. The final run on `033fc1f` (one more integration test, F-7) gave the same results except integration 158 passed, 1 skipped, and secret scan 295 files (M4_RELEASE_READINESS §5).

| Gate | Command | Result on `690aa4e` |
|---|---|---|
| Format | `npm run format:check` | PASS |
| Lint | `npm run lint` (`eslint . --max-warnings=0`) | PASS, 0 warnings |
| Typecheck | `npm run typecheck` | PASS |
| Unit | `npm run test:unit` | PASS — scripts 5/5, contracts 5/5, API 141/141 (9 files), web 87/87 (10 files); 0 failed, 0 skipped |
| Integration (real PostgreSQL) | `npm run test:integration` | PASS — 157 passed, 1 skipped (15 files; the skipped file is the opt-in M3 scale fixture, run separately in §5.2), 0 failed, 116 s |
| OpenAPI drift | `npm run openapi:check` | PASS — 71 paths / 81 operations |
| Secret scan | `npm run security:secrets` | PASS — 293 files, no findings |
| Dependency review | `npm run security:deps-reviewed` | PASS — 51 direct dependencies, pinned and reviewed (no new dependency in M4) |
| Vulnerability audit | `npm run security:audit` | PASS — 0 high or critical; 10 moderate in the dev-only ESLint chain (R-012, unchanged) |
| Build | `npm run build` | PASS |
| Bundle budget | `npm run check:bundle` | PASS — initial JS 540.5 KiB raw / 168.6 KiB gzip of 560 KiB (R-031: 96.5 % used) |
| E2E | `npx playwright test` after the build (Playwright 1.64.1, bundled Chromium) | PASS — 29 passed, 4 skipped (opt-in screenshot specs), 0 failed, 2.8 min |

### 5.2 Performance (indicative, local, not a benchmark)

- M3 scale fixture on M4 code (`M3_SCALE=1`, 2026-11-11, run alone): PASS in 377 s (5,000 orders, 3,000 shipments, 12,000 events, 600 issues plus a neighbouring workspace; Action Center p95 ≤ 1 s asserted). A first run started while unit suites ran in parallel failed with a request `ETIMEDOUT` after 31 s (M4_FINAL_REVIEW F-8).
- Returns at volume: **NOT MEASURED** (no returns fixture; F-13).

### 5.3 Migration upgrade check

New isolated database `orderbridge_m4_scale_upgrade_check`: M1–M3 migrations applied as `ob_migrator`, then 209,698 fictional rows in 31 tables copied from the M3 scale fixture in `orderbridge_test` (6,000 orders, 6,000 order items, 3,300 shipments, 13,200 shipment events, 660 exceptions, 23,160 outbox events), then M4 applied in one transaction: **446 ms** wall time (includes `docker exec`). Every M1–M3 row count unchanged; 6 return tables created; all 7 checked FKs present (6 hand-written M1–M3 ones plus `exceptions_workspace_id_return_id_fkey`); no exception has a `return_id`. An earlier check on a nearly empty copy (`orderbridge_m4_upgrade_check`, 486 ms) is superseded. `orderbridge_dev` was not touched. Both databases are left for the owner to inspect or drop.

### 5.4 GitHub CI

Run 43060742846, attempt 2, on `678600b`: lint, types, unit, security, build PASS; migrations on an empty database PASS; integration 158 passed, 1 skipped (opt-in scale fixture), 0 failed; E2E 29 passed, 4 skipped (opt-in screenshot specs), 0 failed. Attempt 1 failed before E2E because the runner could not resolve the Ubuntu package mirror while installing Playwright's system packages (integration had passed: 158 / 1 skipped); only that job was re-run, with no code change. A local green run is not CI evidence; this is the CI evidence.

## 6. Journeys verified in a real browser

| Journey | Spec | What it proves |
|---|---|---|
| Delivered order → return → close | `returns.e2e.ts` 1 | Carrier, status codes, shipment and delivery file through the UI; start a return from the order; over-quantity blocked; approve; receive by drop-off; inspection gate; decision above cap blocked in money; 427.50 saved with "Decision recorded — no money has been transferred."; close; reopen offered; history; order panel and timeline; axe on each screen |
| Second request and stale screen | `returns.e2e.ts` 2 | Only the remaining unit offered; API over-allocation 422; `OTHER` needs details; a screen with an old version gets the conflict message, reloads and the retry saves |
| List, policy, narrow screens | `returns.e2e.ts` 3 | Tabs and search; policy save (OWNER); no horizontal overflow at 360/390/768 for list and detail |
| M1–M3 journeys | other specs | Unchanged; the M1 320 px shell test caught F-1 |
| Evidence screenshots | `screenshots-m4.e2e.ts` (opt-in) | 11 screens at 1440 and 390 px in [m4-screenshots/](m4-screenshots/), captured on a clean tree at `009258b`; reviewed in M4_FINAL_REVIEW §3 |

Not covered in a browser: a manual screen-reader pass, manual RTL review of the returns screens, real browser zoom, slow or offline network, browsers other than Chromium.

## 7. Deviations and decisions taken while building

DR-051 (**APPROVED** 2026-11-11, docs/18): reopening a closed return goes back to `INSPECTED`, or `RECEIVED` if inspection was skipped; a decision can be re-recorded before closing (new revision supersedes); in transit only via a linked return shipment; approval approves the full requested quantity; settings tabs wrap at narrow widths.

## 8. Open items

[M4_FINAL_REVIEW.md](M4_FINAL_REVIEW.md) §1 (F-4, F-9 … F-14) and [M4_RELEASE_READINESS.md](M4_RELEASE_READINESS.md).
