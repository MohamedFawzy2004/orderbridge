# Milestone M8 — demo, documentation and release passport

Template A ([reference/10](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-a--milestone-report-docsmilestonesmnreportmd)). NOT RUN means not run. A skipped test is not a passed test.

| Field | Value |
|---|---|
| Date and time zone | 2026-11-21 … 2026-11-22, Africa/Cairo |
| Owner / implementer | Product owner (repository owner) / Claude (AI coding agent). The implementer wrote this report; it is **not** an independent review |
| Branch and commit | `feature/m8-completion` (local, not pushed), stacked on `fix/route-focus-test-race` `66829af`, base `main` `4fe134a`. Code last changed in `daeb3c9`; gates in §3 ran on `{{SHA}}` |
| Machine | Windows 11 Home 10.0.26300; Intel i7-13650HX, 20 logical CPUs, 15.7 GB RAM; Node 24.19.0, npm 11.17.0; PostgreSQL 18.6 (Docker, `orderbridge-db-1`); Playwright 1.64.1 (Chromium 156, Firefox and WebKit as bundled) |
| Machine load | A game was running on the same machine during the M8 runs (60–100 % CPU, about 2.5 GB RAM free). It is disclosed wherever a result may depend on it (§3.2, §5) |
| Scope | Brief "ORDERBRIDGE — FINAL PRODUCT COMPLETION AND ACCEPTANCE" and the M8 plan ([M8_PLAN](M8_PLAN.md)). Roadmap [17 §2 M8](../17_MILESTONE_ROADMAP.md) |
| Status | **TESTED locally.** Not pushed, so CI has not run on this candidate |

## 1. Implemented requirements and tasks

| ID | Acceptance criteria | Paths | Test evidence | Status |
|---|---|---|---|---|
| A-01 FR-053, SEC-028, US-047, SCR-22, T-072 | Demo mode: server `DEMO_MODE`; startup guard (refuses any non-demo workspace); 21 listed routes refused with 403 `DEMO_RESTRICTED` before anything runs (DR-058); log-only mail; storefront network refused; banner from `GET /api/v1/meta`; fictional seed through the real API; `demo:reset` only on a `*_demo` database | `apps/api/src/modules/demo/`, `apps/api/src/http/pipeline.ts`, `scripts/demo-*.mjs`, `scripts/lib/demo-target.mjs`, `apps/web/src/layout/DemoBanner.tsx` | `demo.int.test.ts` (8), `demo-target.test.mjs`, `DemoBanner.test.tsx`, `e2e/demo/demo.demo.ts` (T-072) | DONE |
| A-03 NFR-020 | Branch coverage measured; `sla.ts` and `matching.ts` brought above 90 % with behaviour tests | `apps/api/test/unit/sla-edges.test.ts` and others | `sla-edges.test.ts`, calendar and COD re-run tests (mutation-checked) | DONE |
| A-07 SEC-025, T-077 | CycloneDX SBOM of production dependencies, no new dependency | `package.json` `release:sbom` | [sbom-production.cdx.json](../release/sbom-production.cdx.json) | DONE |
| A-08 NFR-002, T-073 | Browser end-to-end time of the Action Center first page at volume, with the machine recorded | `e2e/demo/perf.demo.ts` | [m8-perf/perf.json](m8-perf/perf.json) | {{A08}} |
| A-09 SEC-038 | Email content rules (app-origin links only, no member-typed text, token once) | `infra/mailer.ts`, `workspaces/service.ts` | `m8-mail-hygiene.int.test.ts` (2) | DONE (provider still open, DR-018) |
| A-11 NFR-007, T-058 | RTL visual pass on the running demo | `e2e/demo/screenshots.demo.ts` (`rtl-*` captures), SS-11 | 10 RTL captures, axe and overflow clean | DONE for the layout; Arabic copy is V1.1 (ADR-0008) |
| A-14 | T-IDs added to untagged tests (T-020, T-057, T-058, T-059, T-061, T-077) | test titles | traceability scan | DONE |
| A-15 | ERD doc drift (DB-08) corrected | `docs/06_DATABASE_ERD.md` | — | DONE |
| Journey D | Invitation → role → authorized operation → audit history in the browser | `e2e/journey-access.e2e.ts` | three engines | DONE |
| Journey E | Backup → isolated restore → data verified → built app started on the copy | `e2e/demo/recovery.demo.ts` | Chromium | DONE |
| SS-01…SS-12 | Twelve screenshot cases from doc 04 §9, captured from the running demo with axe and overflow checks | `e2e/demo/ss-cases.demo.ts` | [ss/README](m8-screenshots/ss/README.md) | DONE |

### Defects found in M8 and fixed

| ID | Severity | Defect | Found by | Fix and test |
|---|---|---|---|---|
| R-069 | P1 | Report a problem in the Action Center always failed: the form sent no order, and the API rightly refused it | Journey D E2E | `d6d0a77`: order-number field; unit and E2E |
| F-M8-2 | P2 | The invitation email quoted member-typed names, which could hold URLs or line breaks | A-09 test | `8ed8562`: no member-typed text in any email; names refuse control and bidi characters |
| F-M8-3 | P2 | Status import: the problem rows loaded after the Import button was shown, so the layout moved and a click could land on the wrong control (Firefox E2E failed on it) | Three-engine E2E | `daeb3c9`: loading line and Import disabled until the rows are shown; `statusImport.test.tsx` (mutation-checked) |
| SS finding 1 | P2 | No storefront-conflict banner on the order page | Screenshot review | `5b52a14`, unit test, SS-05 |
| SS findings 2–7 | P3 | Drawer not dimmed behind a dialog; phone cards scrolling at 400 % zoom; zero-minute seed KPIs; Items table cut off at 1024 px; two copy errors | Screenshot review | `78e5369`, `7e7304b`, `5d4dfc7`, `8744a4e` |
| F-M8-1 | P3 | An Action Center command retried after a timeout could return a stale detail | Code review | `8ed8562`: detail and idempotent response stored inside the command transaction |
| R-068 | P3 | `fast-check` was used by contract tests but not declared (phantom dependency) | Clean-clone check | `8744a4e`: declared at 3.23.2 and reviewed |

## 2. UI and screenshots

All from the running fictional demo (`npm run build`, `demo:reset`, `demo:start`), Chromium, locale en-GB, time zone Africa/Cairo. Nothing mocked or edited. Commit and browser are in each folder's `metadata.json`.

| Set | Viewports | Browser | Real running build? | Path | A11y and overflow findings |
|---|---|---|---|---|---|
| SS-01…SS-12 | 1440, 360, 1920, 1024, 390, 768, 320 (400 % zoom) | Chromium {{CHROMIUM}} | Yes, `{{SS_SHA}}` | [m8-screenshots/ss](m8-screenshots/ss/README.md) | {{SS_RESULT}} |
| Ten main surfaces × six widths, RTL, zoom, phone sheet | 360, 390, 768, 1024, 1440, 1920 | Chromium {{CHROMIUM}} | Yes, `{{SS_SHA}}` | [m8-screenshots](m8-screenshots/) | {{SURF_RESULT}} |

Manual screen-reader pass: **NOT RUN** (A-05, needs a person). Usability sessions: **NOT RUN** ([study](../usability/USABILITY_STUDY.md)).

## 3. Quality-gate executions on the final candidate

### 3.1 Gates

{{GATES_TABLE}}

### 3.2 Notes on the runs

{{RUN_NOTES}}

## 4. Database, migrations and security changes

- **Migrations:** none added in M8. The 16 existing migrations apply cleanly to the test and demo databases.
- **Workspaces and roles:** no permission change. Demo mode adds a refusal (403 `DEMO_RESTRICTED`) for 21 routes when `DEMO_MODE=true`; with `DEMO_MODE=false` (the default) nothing changes. T-033's route inventory now includes the public `GET /api/v1/meta`, which returns only `demoMode`.
- **Threat-model delta:** a new trust boundary, demo ↔ production data. Mitigations: the startup guard (API and worker exit when any non-demo workspace exists), `demo:reset` refusing any database whose name does not end in `_demo`, and no outbound mail or storefront calls in demo mode. Tests: `demo.int.test.ts`, `demo-target.test.mjs`, T-072. Email content (SEC-038) is now tested.
- **Secrets and PII:** fictional data only. The demo password is generated into `.demo/demo.env` (git-ignored) and never printed. Secret scan clean (§3).
- **Rollback and restore:** Journey E restored an encrypted backup into a new `*_restore_drill` database, compared it table by table (0 differences), started the built app on the copy, checked a pre-backup change as a signed-in user, then dropped the copy.

## 5. Deviations, failures and blockers

{{DEVIATIONS}}

## 6. Risk and traceability updates

- [12 Risk register](../12_RISK_REGISTER.md) updated: **YES** (R-068 and R-069 closed; notes on R-002/R-033, R-058, R-066, R-067).
- [Traceability CSV](../REQUIREMENTS_TRACEABILITY.csv) updated: **YES** (FR-053, SEC-028, US-047, T-072, FR-023, NFR-007, SEC-025, SEC-038, NFR-002).
- [Completeness audit](../FINAL_COMPLETENESS_AUDIT.md) updated with the closing state.
- Deferred work and its approval: Arabic copy (V1.1, ADR-0008); the Analytics screen merged into Overview (DR-055). **No approved MVP function was moved to V1.1 in M8.**

## 7. Readiness recommendation

- **Milestone accepted?** RECOMMEND YES, subject to CI on the pushed candidate. The owner decides.
- **Verdicts** ([final acceptance report](../FINAL_ACCEPTANCE_REPORT.md)): FUNCTIONALLY_COMPLETE **YES** · PORTFOLIO_READY **YES** · DEMO_READY **NO** for a public demo, **YES** for a local one · PRODUCTION_READY **NO**.
- **Approvals needed for the next step:** push both branches and open their PRs; after CI is green, merge (route-focus fix first, then M8). Optional decisions are listed in the final acceptance report §6.
- **Git status at the end:** {{GIT_END}}
- No NOT RUN check is claimed as passed.
