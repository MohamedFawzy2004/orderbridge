# Milestone M8 — demo, documentation and release passport

Template A ([reference/10](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-a--milestone-report-docsmilestonesmnreportmd)). NOT RUN means not run. A skipped test is not a passed test.

| Field | Value |
|---|---|
| Date and time zone | 2026-11-21 … 2026-11-22, Africa/Cairo |
| Owner / implementer | Product owner (repository owner) / Claude (AI coding agent). The implementer wrote this report; it is **not** an independent review |
| Branch and commit | `feature/m8-completion` (local, not pushed), stacked on `fix/route-focus-test-race` `66829af`, base `main` `4fe134a`. Code last changed in `daeb3c9`; gates in §3 ran on `2880481` and on the earlier commits named in each row |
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
| A-08 NFR-002, T-073 | Browser end-to-end time of the Action Center first page at volume, with the machine recorded | `e2e/demo/perf.demo.ts` | [m8-perf/perf.json](m8-perf/perf.json) | DONE: p95 993 ms, baseline met narrowly, aspirational not met (§3.2) |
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
| F-M8-4 | P2 (test) | WebKit shortcut test pressed `?` before the lazy page rendered | Final three-engine E2E | `f83a3c7`: wait for the page heading; 30/30 on WebKit |
| SS findings 2–7 | P3 | Drawer not dimmed behind a dialog; phone cards scrolling at 400 % zoom; zero-minute seed KPIs; Items table cut off at 1024 px; two copy errors | Screenshot review | `78e5369`, `7e7304b`, `5d4dfc7`, `8744a4e` |
| F-M8-1 | P3 | An Action Center command retried after a timeout could return a stale detail | Code review | `8ed8562`: detail and idempotent response stored inside the command transaction |
| R-068 | P3 | `fast-check` was used by contract tests but not declared (phantom dependency) | Clean-clone check | `8744a4e`: declared at 3.23.2 and reviewed |

## 2. UI and screenshots

All from the running fictional demo (`npm run build`, `demo:reset`, `demo:start`), Chromium, locale en-GB, time zone Africa/Cairo. Nothing mocked or edited. Commit and browser are in each folder's `metadata.json`.

| Set | Viewports | Browser | Real running build? | Path | A11y and overflow findings |
|---|---|---|---|---|---|
| SS-01…SS-12 | 1440, 360, 1920, 1024, 390, 768, 320 (400 % zoom) | Chromium 156.0.8078.4 | Yes, `6defe1d`, clean tree | [m8-screenshots/ss](m8-screenshots/ss/README.md) | 12 of 12 passed; 0 axe or overflow findings |
| Ten main surfaces × six widths, RTL, zoom, phone sheet | 360, 390, 768, 1024, 1440, 1920 | Chromium 156.0.8078.4 | Yes, `6defe1d`, clean tree | [m8-screenshots](m8-screenshots/) | Passed; 0 axe or overflow findings |

Manual screen-reader pass: **NOT RUN** (A-05, needs a person). Usability sessions: **NOT RUN** ([study](../usability/USABILITY_STUDY.md)).

## 3. Quality-gate executions on the final candidate

### 3.1 Gates

Each row names the commit it ran on. The application code (`apps/`, `packages/`, `prisma/`) is identical from `daeb3c9` to `2880481`; the commits after `daeb3c9` change only E2E specs, documentation and captured evidence. Database: PostgreSQL 18.6 in Docker, `orderbridge_test` for tests and `orderbridge_demo` for the demo.

| Command | Commit | Environment | Passed | Failed | Skipped | Outcome |
|---|---|---|---:|---:|---:|---|
| `npm run format:check` | final tree | Prettier | — | 0 | — | PASS |
| `npm run lint` (`--max-warnings=0`) | final tree | ESLint, module-boundary rules | — | 0 | — | PASS |
| `npm run typecheck` | `2880481` | TypeScript strict, all workspaces | — | 0 | — | PASS |
| `npm run test:unit` (scripts, contracts, API, web) | `2880481` | node:test + Vitest | 567 | 0 | 0 | PASS: scripts 26, contracts 25, API 294, web 222 |
| `npm run test:unit -w @orderbridge/web` | `daeb3c9` | Vitest | 222 | 0 | 0 | PASS (see §3.2 for the first, overloaded attempt) |
| `npm run test:integration` (incl. T-033 matrix, T-034 cross-tenant sweep, T-001…T-020 money, webhooks, races, demo restrictions) | `2880481` | real PostgreSQL 18.6 | 328 | 0 | 1 | PASS (the skip is `scale-m3`, the opt-in 5k fixture run in M7) |
| E2E `E2E_ENGINES=chromium,firefox,webkit npx playwright test` — Chromium | `daeb3c9` | Chromium 156, built app | 38 | 0 | 8 | PASS (skips: 7 opt-in capture specs, INT-WOO-V01 run separately) |
| same run — Firefox | `daeb3c9` | Playwright Firefox | 38 | 0 | 8 | PASS (same skips) |
| same run — WebKit | `daeb3c9` | Playwright WebKit | 31 | 1 | 14 | FAIL → fixed: a test race (F-M8-4, §5); 6 skips are keyboard-only journeys WebKit's Tab model cannot run |
| WebKit re-run of `action-center.e2e.ts` ×10 after the fix | `f83a3c7` | Playwright WebKit | 30 | 0 | 0 | PASS; Chromium and Firefox 6 passed |
| INT-WOO-V01 `e2e/woocommerce-local.e2e.ts` (Journey C) | `f83a3c7` | real local store: WordPress 7.1.4, WooCommerce 11.3.0 (zip sha256 `d9eb1e46…`) | 1 | 0 | 0 | PASS (2.2 min) |
| Demo T-072 `e2e/demo/demo.demo.ts` | `0b97fa4` | built app, `DEMO_MODE=true`, `orderbridge_demo` | 2 | 0 | 0 | PASS |
| Journey E `e2e/demo/recovery.demo.ts` (backup → isolated restore → app on the copy) | `0b97fa4` | encrypted backup, new `*_restore_drill` DB | 1 | 0 | 0 | PASS |
| SS-01…SS-12 `e2e/demo/ss-cases.demo.ts` | `6defe1d` | Chromium 156, clean tree | 12 cases | 0 | 0 | PASS, 0 axe or overflow findings |
| Surfaces × 6 widths, RTL, zoom `e2e/demo/screenshots.demo.ts` | `6defe1d` | Chromium 156, clean tree | 1 | 0 | 0 | PASS, 0 axe or overflow findings |
| A-08 `e2e/demo/perf.demo.ts` | `8069188` | Chromium 156, clean tree | 1 | 0 | 0 | PASS: Action Center p95 993 ms (§3.2) |
| `npm run build` + `npm run check:bundle` | `daeb3c9` | Vite production build | — | 0 | — | PASS: 527.7 KiB raw, 164.8 KiB gzip of 560 KiB |
| `npm run openapi:check` | `f83a3c7` | generated vs committed | — | 0 | — | PASS: 114 paths, 126 operations |
| `npm run security:secrets` | final tree | repository scan | — | 0 | — | PASS: 506 files, no findings |
| `npm run security:audit` | `daeb3c9` | npm audit, strict gate | — | 0 | — | PASS: no unreviewed high or critical; production install clean; `effect@3.22.1` via the reviewed override |
| `npm run security:deps-reviewed` | `daeb3c9` | dependency table | — | 0 | — | PASS: 52 direct dependencies pinned and reviewed |
| `npm run release:sbom` | `8069188` | npm 11 CycloneDX 1.5 | — | — | — | DONE: 123 production components |
| Container run and image scan | — | — | — | — | — | **NOT RUN** (D-4b, owner) |
| CI on GitHub | — | — | — | — | — | **NOT RUN** (branch not pushed) |
| Manual screen-reader pass, usability sessions | — | — | — | — | — | **NOT RUN** (need people) |

### 3.2 Notes on the runs

- **Machine load, first attempt (`daeb3c9`).** A game was running on the same machine (CPU 60–100 %, about 2.5 GB RAM free). Web unit failed 58 of 206 (50 were 5 s test timeouts; Vitest could not start two workers, so 16 tests never ran) and E2E stopped with 69 tests not run. Nothing was skipped or retimed: the same suites were re-run unchanged on a quiet machine (CPU 6–25 %) and those are the results above. Docker Desktop closed once during the later runs; it was restarted and the affected runs were repeated from the start.
- **F-M8-4, WebKit shortcut test.** `below 1024 px … the shortcut list is a labelled dialog` failed 5 of 5 times on WebKit. Recording the page at the keydown showed the URL already at `/action-center` but no page heading, no loading status and no key listener: the router transition keeps the redirect's empty outlet on screen until the lazy page renders, and `?` went nowhere. The test now waits for the page's heading; assertions, timeouts and the shortcut code are unchanged (`f83a3c7`). It passed on WebKit in M7 by timing.
- **SS-08 assertion.** The capture spec still expected the old message "At most 1", replaced in `8744a4e`. Updated (`8069188`); the capture shows the new text.
- **A-08 method.** The first timing run reported p95 1,070 ms in two clusters near 600 and 1,000 ms. Request timing showed the first row at about 730–980 ms; the clusters were Playwright's visibility polling (100/250/500/1000 ms backoff), not the page. The spec now measures inside the page from navigation start to the first data row painted, and still asserts that the row is visible (`8069188`). Result: Browser timing at volume (A-08, `8069188`, [perf.json](m8-perf/perf.json)): built demo app in Chromium 156 at 1440x900, 5,000 orders and 600 open issues, measured in the page from navigation start to the first data row painted, 20 runs. Action Center p50 927 ms, **p95 993 ms**: the 1 s baseline (NFR-002) is met by a narrow margin and the 600 ms aspirational target is not. Orders list p95 483 ms. Throttled to slow 4G with CPU x4, the Action Center p95 is 2,950 ms. Server-side p95 on the full perf-5k fixture was 138 ms in M7. All on one laptop (i7-13650HX), so not a hosted figure. Where the time goes, on this machine: about 190 ms to the session; the page's data requests start only when the lazy route renders (about 130 ms after its code chunk); the list and the shift-briefing queries run in parallel (about 150–300 ms); then about 150 ms to render. These are leads for the 600 ms target, not changes made in M8.
- **Integration.** The full suite ran on `2880481`. Between the previous full run (`d6d0a77`: 328 passed, 1 skipped) and `2880481` the API, contracts and schema changed only in one test title and a dev-dependency declaration.

## 4. Database, migrations and security changes

- **Migrations:** none added in M8. The 16 existing migrations apply cleanly to the test and demo databases.
- **Workspaces and roles:** no permission change. Demo mode adds a refusal (403 `DEMO_RESTRICTED`) for 21 routes when `DEMO_MODE=true`; with `DEMO_MODE=false` (the default) nothing changes. T-033's route inventory now includes the public `GET /api/v1/meta`, which returns only `demoMode`.
- **Threat-model delta:** a new trust boundary, demo ↔ production data. Mitigations: the startup guard (API and worker exit when any non-demo workspace exists), `demo:reset` refusing any database whose name does not end in `_demo`, and no outbound mail or storefront calls in demo mode. Tests: `demo.int.test.ts`, `demo-target.test.mjs`, T-072. Email content (SEC-038) is now tested.
- **Secrets and PII:** fictional data only. The demo password is generated into `.demo/demo.env` (git-ignored) and never printed. Secret scan clean (§3).
- **Rollback and restore:** Journey E restored an encrypted backup into a new `*_restore_drill` database, compared it table by table (0 differences), started the built app on the copy, checked a pre-backup change as a signed-in user, then dropped the copy.

## 5. Deviations, failures and blockers

| ID | Severity | Reproduction | Impact | Fix or proposal | Owner |
|---|---|---|---|---|---|
| F-M8-4 | P2 (test) | WebKit, `action-center.e2e.ts` at 390 px, `?` pressed after sign-in | Test failed 5/5; the shortcut itself works once the page is shown | Fixed in the test (`f83a3c7`), 30/30 | Claude — done |
| F-M8-5 | P3 | Sign in; for a moment the shell shows an empty content area before the Action Center renders | Sub-second blank area with no loading skeleton (router transition) | Show the route skeleton during lazy navigations, or prefetch the route. Not changed this late in the release | Claude — open, proposed for a follow-up |
| F-M8-6 | P3 | Orders → Import CSV: the saved-mappings panel appears after it loads and moves the form below it | Layout shift; no commit button moves, so no wrong click (unlike F-M8-3) | Reserve its space while loading | Claude — open |
| A-08 margin | Note | `perf.demo.ts` | p95 993 ms against a 1 s baseline; 600 ms aspirational not met | Start the list request with the route, merge the briefing and list queries; re-measure on the hosted environment | Owner decides priority |
| A-05, A-10, A-12, CI, HB-1, HB-2, HB-8 | Blocked | — | Evidence only a person, a host or the owner can give | See the final acceptance report §5–§6 | Owner |

## 6. Risk and traceability updates

- [12 Risk register](../12_RISK_REGISTER.md) updated: **YES** (R-068 and R-069 closed; notes on R-002/R-033, R-058, R-066, R-067).
- [Traceability CSV](../REQUIREMENTS_TRACEABILITY.csv) updated: **YES** (FR-053, SEC-028, US-047, T-072, FR-023, NFR-007, SEC-025, SEC-038, NFR-002).
- [Completeness audit](../FINAL_COMPLETENESS_AUDIT.md) updated with the closing state.
- Deferred work and its approval: Arabic copy (V1.1, ADR-0008); the Analytics screen merged into Overview (DR-055). **No approved MVP function was moved to V1.1 in M8.**

## 7. Readiness recommendation

- **Milestone accepted?** RECOMMEND YES, subject to CI on the pushed candidate. The owner decides.
- **Verdicts** ([final acceptance report](../FINAL_ACCEPTANCE_REPORT.md)): FUNCTIONALLY_COMPLETE **YES** · PORTFOLIO_READY **YES** · DEMO_READY **NO** for a public demo, **YES** for a local one · PRODUCTION_READY **NO**.
- **Approvals needed for the next step:** push both branches and open their PRs; after CI is green, merge (route-focus fix first, then M8). Optional decisions are listed in the final acceptance report §6.
- **Git status at the end:** `feature/m8-completion`: 21 local commits on top of `fix/route-focus-test-race` `66829af` (1 commit on `main` `4fe134a`), the last being the commit that adds this report; working tree clean; **nothing pushed**. Untouched: the `OrderBridge-ui` and `gifted-margulis` worktrees, the `*_upgrade_check` databases. An empty `D:\Users` folder exists outside the repository (origin unknown; left for the owner).
- No NOT RUN check is claimed as passed.
