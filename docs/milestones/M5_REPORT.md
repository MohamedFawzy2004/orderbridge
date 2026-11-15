# Milestone M5 — COD reconciliation

| | |
|---|---|
| Date | 2026-11-15, Africa/Cairo |
| Authorization | "ORDERBRIDGE — FINAL PROJECT COMPLETION MASTER PROMPT" (owner, 2026-11-15); money model approved in one consolidated request ([PROJECT_COMPLETION_PROGRESS](../PROJECT_COMPLETION_PROGRESS.md) §1) |
| Branch | `feature/m5-cod` from `main` `f5f542d` (PR #5 merge, main CI 43690774938 green) |
| Plan, decisions | [M5_PLAN.md](M5_PLAN.md); DR-004, DR-006, F-04, F-05, F-29 approved 2026-11-15; DR-052 (a)–(p) as built, PROPOSED until the owner confirms with the merge; DR-009 (MFA) and DR-015 (interviews) deferred as before |
| Machine | i7-13650HX (20 logical processors), 15.7 GB RAM, Windows 11 Home, Node v24.19.0, PostgreSQL 18.6 in Docker (`orderbridge-db-1`), Chromium bundled with Playwright 1.64.1 |

Status words (CLAUDE.md §11): PASS, PARTIAL, FAIL, BLOCKED, NOT TESTED, DEFERRED. Evidence in §1–§6 is local; GitHub CI on the pushed branch is §5.4. Fictional data only. **No money moves anywhere in M5:** there is no payment, bank transfer, refund transfer, write-off or currency conversion; decisions and adjustments are records for people to act on.

## 1. Acceptance criteria

### Stories and requirements (US-034 … US-040, FR-037 … FR-044)

| Requirement | Evidence | Status |
|---|---|---|
| FR-037 / US-034 statement upload → preview → commit: encoding and delimiter detection, mapping, exact parsing, row diagnostics, header total, duplicate file and line detection, corrections | `cod.int.test.ts` "statement import" (3), duplicates, same file twice, header total, corrected statement; E2E journey (UI import with axe) | PASS |
| FR-038 / US-035 fee agreement versions: append-only, optimistic, closed for finalized periods; fixed + percent (bps, half-up) | "versions are append-only, optimistic and closed for finalized periods"; unit fee arithmetic; web fee tests; E2E (UI) | PASS |
| FR-039 / US-036 strict matching: only exact, unambiguous lines match; everything else `NEEDS_REVIEW` with every reason | T-001 … T-016 (docs/10 §4.1); unit criteria and properties | PASS |
| FR-040 / US-036 derived settlement (final and provisional, labelled), `EXPECTATION_UNKNOWN` | T-001, T-002, T-003, T-005; settlement panel web tests; E2E "Received in full" on the order | PASS |
| FR-041 / US-037 manual match, accept, mark final, reject, unmatch, dispute; reason required; caps | "manual matches are capped … same-carrier only"; "submit is blocked until every line is matched or decided"; web decision tests | PASS |
| FR-042 / US-038 compensating adjustments with their own review; return after payout proposes one | "a finalized carrier correction reverses the shipment…"; T-010 | PASS |
| FR-043 / US-039 submit → return / approve → finalize; SoD; snapshot hash; immutability | T-013, T-017, T-018; E2E two-person approval | PASS. MFA step-up: **DEFERRED** (DR-009, M7) |
| FR-044 / US-040 reconciliation CSV export, exact and formula-safe | T-063 (unit and API) | PASS. Generic async export job (FR-052): DEFERRED (M7) |

### Integration with M1–M4

| Item | Evidence | Status |
|---|---|---|
| Order detail: COD settlement panel; Order Journey COD lane | Web tests (OPS sees the panel, SUPPORT never calls the API); E2E "COD settlement" region | PASS |
| COD exceptions in the Action Center: `COD_DISCREPANCY`, `COD_NOT_REMITTED`, auto-resolved | "opens COD_DISCREPANCY when a finalized shipment is short paid…"; "opens COD_NOT_REMITTED after the settlement window…" | PASS |
| M4 refund decisions → adjustment proposal | T-010 | PASS for decisions recorded after M5; earlier outbox events are not replayed (R-033) — PARTIAL |
| Navigation and permissions: COD for OWNER and FINANCE; OPS sees shipment settlement only | `access.int.test.ts` (route inventory and `SCOPE_REFUSED`); web nav test | PASS |
| Audit and outbox for every command | Lifecycle tests read audit actions and outbox events | PASS |

### Tests named in the plan

T-001 … T-020 and T-063: **all PASS**, mapped one by one in [docs/10 §4.1](../10_TEST_STRATEGY.md). Concurrency (T-013 approvals, concurrent manual matches) ran against real PostgreSQL.

## 2. Implemented

- **API** (`apps/api/src/modules/cod`): fee agreements; statement import (upload, preview, rows, commit, discard); matching runs; line decisions; statement review, finalization with SHA-256 snapshot; adjustments with review; settlement read model; CSV export; refund-proposal worker consumer; COD exception rules (`exceptions/cod-rules.ts`).
- **Rules** (`packages/contracts/src/cod-rules.ts`): exact parsing, fee math, line criteria, settlement status, export safety — pure and property-tested.
- **Web** (`apps/web/src/pages/cod`): statements list (SCR-13), import wizard, statement workspace (SCR-14), adjustments (SCR-15), fee agreements (`/cod/fees`), order settlement panel, COD lane in the Order Journey. COD strings in a lazy i18n bundle.
- **Database:** three additive migrations: `20261115090000_m5_cod` (7 tables plus a counter, SoD checks, immutability, allocation cap, grants), `20261115120000_m5_cod_sod_submitter`, `20261115130000_m5_cod_statement_file_scope`. Earlier migrations unchanged.

## 3. Endpoints

89 paths / 101 operations (M4: 71 / 81). As built: [07 §3.7](../07_API_CONTRACTS.md).

## 4. Security

[09 §13](../09_SECURITY_THREAT_MODEL.md): every row TESTED except MFA step-up (DEFERRED, M7).

## 5. Actual test and gate results

### 5.1 Gates

Run one after another on the machine above, all on the tree of commit `8ebe57d` (after the D-6 … D-8 fixes).

| Gate | Command | Result |
|---|---|---|
| Format | `npm run format:check` | PASS |
| Lint | `npm run lint` | PASS, 0 warnings |
| Typecheck | `npm run typecheck` | PASS |
| Unit | `npm run test:unit` | PASS — scripts 5/5, contracts 25/25, API 141/141, web 151/151; 0 failed, 0 skipped |
| Integration (real PostgreSQL) | `npm run test:integration` | PASS — 186 passed, 1 skipped (opt-in M3 scale fixture), 0 failed (16 files, 212 s) |
| OpenAPI drift | `npm run openapi:check` | PASS — 89 paths / 101 operations |
| Secret scan | `npm run security:secrets` | PASS — 355 files, no findings |
| Dependency review | `npm run security:deps-reviewed` | PASS — 51 direct dependencies (no new dependency in M5) |
| Vulnerability audit | `npm run security:audit` | PASS — 0 high or critical; 9 moderate in the dev-only ESLint chain (R-012) |
| Build | `npm run build` | PASS |
| Bundle budget | `npm run check:bundle` | PASS — 552.8 KiB raw / 172.0 KiB gzip of 560 KiB (R-031: 98.7 %) |
| E2E | `npx playwright test` after the build (Playwright 1.64.1, bundled Chromium) | PASS — 32 passed, 5 skipped (opt-in screenshot specs, including M5), 0 failed, 1.7 min |

### 5.2 Mutation checks (tests prove the rule, not only the happy path)

| Rule broken on purpose | Test that failed | Restored |
|---|---|---|
| Statement Approve not disabled for the importer | `cod.test.tsx` SoD test | yes |
| Adjustment Approve uses the creator only (ignores the submitter of a system proposal) | "does not let the submitter approve a system proposal" | yes |
| Fee form remounts after save (confirmation lost) | "keeps the confirmation after the list refreshes…" | yes |
| Settlement counts DRAFT adjustments in the provisional figure (F-04) | "a finalized carrier correction reverses the shipment…" | yes |
| Old DB check (vacuous for a NULL creator) | T-010 direct-SQL assertion (passes only with migration `20261115120000`) | by construction: the row's creator is NULL, asserted in the same test |

### 5.3 Defects found and fixed during M5 verification

| # | Defect | Found by | Fix |
|---|---|---|---|
| D-1 | Statement screen disabled Approve for the submitter, the API blocks only the importer (DR-006) | Self-review | UI importer-only; copy updated; web test |
| D-2 | System adjustment proposals: the DB SoD check was vacuous (no creator) | Self-review | Migration `20261115120000`; DB-level test |
| D-3 | Fee version saved but the confirmation vanished (form remounted on refresh) | E2E | Form keyed by carrier only; fields cleared; web test |
| D-4 | A byte-identical statement from a second carrier, and every corrected reissue, refused by the M2 committed-file index | New T-007 / T-012 tests | Migration `20261115130000` (COD keeps its carrier-scoped rule) |
| D-5 | Test titles cited docs/10 IDs wrongly (T-005, T-008, T-012, T-014) | Docs mapping | Titles corrected |
| D-6 | Provisional settlement counted DRAFT adjustments (an unreviewed +350.00 made a short shipment look "Received in full"), contrary to F-04 | Evidence screenshots | Adjustments count in either figure only once finalized; new entry state `NOT_COUNTED` with its own label; integration assertion |
| D-7 | Order Money panel still said COD settlement "comes in later milestones" | Evidence screenshots | Copy points to the COD settlement panel |
| D-8 | Statement workspace hid the Actions column at 1440 px (side panel took the width) | Evidence screenshots | Side panel moves beside the table only from 1536 px (`2xl`) |

### 5.4 GitHub CI

PR [#7](https://github.com/MohamedFawzy2004/orderbridge/pull/7), CI run [43734102266](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/43734102266) on head `9d4577f` (the code and screenshots of this report): **success**, 2026-11-15 16:11:54–16:18:49 UTC. Ubuntu runner, Node 24.19.0, `postgres:18.6-alpine`, Chrome for Testing 156.0.8078.4 (Playwright Chromium).

| Job | Result |
|---|---|
| Lint, types, unit, security, build | PASS — scripts 5/5, contracts 25/25, API 141/141, web 151/151; secret scan 355 files, no findings; 51 direct dependencies pinned; audit 0 high or critical (9 moderate, R-012); initial JS 552.8 KiB / 172.0 KiB gzip of 560 KiB |
| Integration (real PostgreSQL) and E2E | PASS — integration 186 passed, 1 skipped (opt-in M3 scale fixture), 15 files + 1 skipped; E2E 32 passed, 5 skipped (opt-in screenshot specs), 2.6 min |

The commit that adds this paragraph changes documentation only (this report, the progress tracker and DR-052 (p)); its CI run is recorded in the PR before merge.

## 6. Journeys verified in a real browser

| Journey | Spec | What it proves |
|---|---|---|
| Fee agreement → statement import → strict match → submit → second FINANCE member approves → finalize → order shows "Received in full" | `cod.e2e.ts` 1 | Invitation of a FINANCE member, fee form, import wizard, Matched line, importer's Approve disabled, approval in the other person's session, finalized snapshot and correction link, settlement panel; axe on fee, list, preview, draft and finalized screens |
| Phone width | `cod.e2e.ts` 2 | Statement screen at 390 px without page-wide horizontal scrolling; axe |
| FINANCE list | `cod.e2e.ts` 3 | The approving member sees the statement list |
| M1–M4 journeys | other specs | Unchanged |
| Evidence screenshots | `screenshots-m5.e2e.ts` (opt-in) | 13 captures at 1440 and 390 px in [m5-screenshots/](m5-screenshots/) with `metadata.json` (browser, viewport, commit): fee agreements, import preview, draft with NEEDS_REVIEW lines, line decision, importer's view in review, finalized statement, statement list, adjustments, order settlement complete and partial. Fictional data, captured from the running app |

Not covered in a browser: manual screen-reader pass, manual RTL review of the COD screens, real browser zoom, slow or offline network, browsers other than Chromium.

## 7. Deviations and decisions taken while building

DR-052 (k)–(p) in [18](../18_DECISION_REGISTER.md): adjustment SoD covers the submitter of a system proposal; fee agreements live under COD (`/cod/fees`), not in carrier settings as planned; the Order Journey gained a COD lane; COD strings load lazily; the M2 committed-file index no longer applies to COD statements; adjustments count in no settlement figure until finalized (F-04).

## 8. Open items

- R-033: refund decisions recorded before M5 existed are not replayed (no real data exists; backfill before any real pilot).
- R-035: shipment status imports keep the workspace-wide committed-file rule (V1.1 backlog).
- R-036: one fee model only; other deductions always need review.
- MFA step-up for approval (DR-009) and the async export job (FR-052): M7.
- KPI-05 (unmatched COD) tile: M7.
- R-001 / DR-015: interviews not conducted; a real pilot stays gated.
