# Milestone M8 — demo, documentation and release passport

Template A ([reference/10](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-a--milestone-report-docsmilestonesmnreportmd)). NOT RUN means not run. A skipped test is not a passed test.

| Field | Value |
|---|---|
| Date and time zone | 2026-11-21 … 2026-11-22, Africa/Cairo |
| Owner / implementer | Product owner (repository owner) / Claude (AI coding agent). The implementer wrote this report; it is **not** an independent review |
| Branch and commit | `feature/m8-completion`, stacked on `fix/route-focus-test-race` `66829af`, base `main` `4fe134a`. Pushed on the owner's approval as [PR #12](https://github.com/MohamedFawzy2004/orderbridge/pull/12) (head `129f131`) and [PR #11](https://github.com/MohamedFawzy2004/orderbridge/pull/11). Later local commits up to `9ed098e` (§8) are not pushed yet. Application code last changed in `1b70e31`; §3 holds the M8 gates, §8 the closing gates |
| Machine | Windows 11 Home 10.0.26300; Intel i7-13650HX, 20 logical CPUs, 15.7 GB RAM; Node 24.19.0, npm 11.17.0; PostgreSQL 18.6 (Docker, `orderbridge-db-1`); Playwright 1.64.1 (Chromium 156, Firefox and WebKit as bundled) |
| Machine load | A game was running on the same machine during the M8 runs (60–100 % CPU, about 2.5 GB RAM free). It is disclosed wherever a result may depend on it (§3.2, §5) |
| Scope | Brief "ORDERBRIDGE — FINAL PRODUCT COMPLETION AND ACCEPTANCE" and the M8 plan ([M8_PLAN](M8_PLAN.md)). Roadmap [17 §2 M8](../17_MILESTONE_ROADMAP.md) |
| Status | **MERGED.** PR #11 → `e58d1c6`, PR #12 → `975971e` on `main`; main CI green on `975971e` (§8.6) |

## 1. Implemented requirements and tasks

| ID | Acceptance criteria | Paths | Test evidence | Status |
|---|---|---|---|---|
| A-01 FR-053, SEC-028, US-047, SCR-22, T-072 | Demo mode: server `DEMO_MODE`; startup guard (refuses any non-demo workspace); 21 listed routes refused with 403 `DEMO_RESTRICTED` before anything runs (DR-058); log-only mail; storefront network refused; banner from `GET /api/v1/meta`; fictional seed through the real API; `demo:reset` only on a `*_demo` database | `apps/api/src/modules/demo/`, `apps/api/src/http/pipeline.ts`, `scripts/demo-*.mjs`, `scripts/lib/demo-target.mjs`, `apps/web/src/layout/DemoBanner.tsx` | `demo.int.test.ts` (8), `demo-target.test.mjs`, `DemoBanner.test.tsx`, `e2e/demo/demo.demo.ts` (T-072) | DONE |
| A-03 NFR-020 | Branch coverage measured; `sla.ts` and `matching.ts` brought above 90 % with behaviour tests | `apps/api/test/unit/sla-edges.test.ts` and others | `sla-edges.test.ts`, calendar and COD re-run tests (mutation-checked) | DONE |
| A-07 SEC-025, T-077 | CycloneDX SBOM of production dependencies, no new dependency | `package.json` `release:sbom` | [sbom-production.cdx.json](../release/sbom-production.cdx.json) | DONE |
| A-08 NFR-002, T-073 | Browser end-to-end time of the Action Center first page at volume, with the machine recorded | `e2e/demo/perf.demo.ts` | [m8-perf/perf.json](m8-perf/perf.json) | DONE: p95 993 ms on `8069188`; after the route change in `1b70e31`, p95 661 ms (§8.3). Baseline met; 600 ms aspirational still not met |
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
| CI on GitHub | `66829af`, `129f131` | GitHub Actions, both jobs | — | 0 | — | PASS (runs 45041597027 and 45041600702, §8.1) |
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
| F-M8-5 | P3 | Sign in; for a moment the shell shows an empty content area before the Action Center renders | Sub-second blank area with no loading skeleton (router transition) | Fixed in `1b70e31` (§8.2) | Claude — done |
| F-M8-6 | P3 | Orders → Import CSV: the saved-mappings panel appears after it loads and moves the form below it | Layout shift; no commit button moves, so no wrong click (unlike F-M8-3) | Fixed in `1b70e31` (§8.2) | Claude — done |
| A-08 margin | Note | `perf.demo.ts` | Was p95 993 ms against a 1 s baseline. After `1b70e31`: p95 661 ms; 600 ms aspirational still not met (§8.3) | Remaining lead: merge the briefing and list queries; re-measure on the hosted environment | Owner decides priority |
| A-05, A-10, A-12, CI, HB-1, HB-2, HB-8 | Blocked | — | Evidence only a person, a host or the owner can give | See the final acceptance report §5–§6 | Owner |

## 6. Risk and traceability updates

- [12 Risk register](../12_RISK_REGISTER.md) updated: **YES** (R-068 and R-069 closed; notes on R-002/R-033, R-058, R-066, R-067).
- [Traceability CSV](../REQUIREMENTS_TRACEABILITY.csv) updated: **YES** (FR-053, SEC-028, US-047, T-072, FR-023, NFR-007, SEC-025, SEC-038, NFR-002).
- [Completeness audit](../FINAL_COMPLETENESS_AUDIT.md) updated with the closing state.
- Deferred work and its approval: Arabic copy (V1.1, ADR-0008); the Analytics screen merged into Overview (DR-055). **No approved MVP function was moved to V1.1 in M8.**

## 7. Readiness recommendation

- **Milestone accepted?** RECOMMEND YES, subject to CI on the pushed closing commits (§8). The owner decides.
- **Verdicts** ([final acceptance report](../FINAL_ACCEPTANCE_REPORT.md)): FUNCTIONALLY_COMPLETE **YES** · PORTFOLIO_READY **YES** · LOCAL_DEMO_READY **YES** · PUBLIC_DEMO_READY **NO** · PRODUCTION_READY **NO**.
- **Approvals needed for the next step:** see §8.5.
- **Git status when §1–§7 were written:** `feature/m8-completion`: 21 local commits on top of `fix/route-focus-test-race` `66829af` (1 commit on `main` `4fe134a`), the last being the commit that adds this report; working tree clean; **nothing pushed**. Untouched: the `OrderBridge-ui` and `gifted-margulis` worktrees, the `*_upgrade_check` databases. An empty `D:\Users` folder exists outside the repository (origin unknown; left for the owner).
- No NOT RUN check is claimed as passed.

## 8. PR review and release closure (brief "FINAL PR REVIEW AND RELEASE CLOSURE")

### 8.1 Pull requests and CI

| PR | Branch → base | Head | Diff checked | CI (both jobs) | State |
|---|---|---|---|---|---|
| [#11](https://github.com/MohamedFawzy2004/orderbridge/pull/11) | `fix/route-focus-test-race` → `main` | `66829af` | 3 test files, no application code | Run 45041597027: "Lint, types, unit, security, build" SUCCESS; "Integration (real PostgreSQL) and E2E" SUCCESS | Open, mergeable |
| [#12](https://github.com/MohamedFawzy2004/orderbridge/pull/12) | `feature/m8-completion` → `fix/route-focus-test-race` | `129f131` | 21 commits, M8 work only, no stray files | Run 45041600702: both jobs SUCCESS | Open, mergeable; stacked on #11 |

CI runs Chromium only (A-10); Firefox and WebKit run locally (§8.4).

### 8.2 F-M8-5 and F-M8-6 fixed (`1b70e31`)

- **F-M8-5, blank content after sign-in.** Reproduced in the real browser (a jsdom test did not show it): after the redirect to the workspace, `main` was empty for about 26 ms and the `/` route had no `main` at all, because a bare `<Navigate>` renders nothing while the router transition waits for the lazy page. Fix: the two redirects keep a loading skeleton on screen (`RedirectWithLoading`, `apps/web/src/layout/routeLoading.tsx`), and the Action Center is loaded by the router (`lazy` with `hydrateFallbackElement`), so the shell always shows a loading state. Tests: `routeLoading.test.tsx` (3), including one that documents the empty `main` with a bare `<Navigate>`.
- **F-M8-6, saved-mappings panel moved the import form.** The panel now keeps one field's height while the list loads, with a labelled loading status (`OneFieldTall` in `ImportWizardPage.tsx`; new string `import.saved.loading`). Measured in the browser: the form below moves 0 px with an empty list and with saved mappings. The size of the original shift was not measured. Test: `orders.test.tsx` "holds the saved-mapping place while the list loads, then shows the select (F-M8-6)"; it fails when the old behaviour is restored.

### 8.3 Action Center timing (A-08, NFR-002)

**Cause found.** The Action Center was a `React.lazy` page under `Suspense`. Once a fallback is on screen, React 19 holds the reveal of the content for about 300 ms, so the page's data requests started only about 520 ms after navigation start. Loading the page through the router's `lazy` avoids that Suspense boundary, and its code chunk now loads in parallel with the session request. No other change was made for speed.

**Before and after, measured back to back on the same machine** (`e2e/demo/perf.demo.ts`, built demo app, Chromium 156, 1440x900, 5,000 orders and 600 open issues, 20 runs each, clean tree):

| Build | Action Center p50 / p95 | Throttled (slow 4G, CPU x4) p50 / p95 | Orders list p50 / p95 (control) | Evidence |
|---|---|---|---|---|
| Before, `129f131` | 965 / 1,228 ms | 2,159 / 2,362 ms | 543 / 602 ms | [perf-before-129f131.json](m8-perf/perf-before-129f131.json) |
| After, `a06923d` (code of `1b70e31`) | 607 / **661 ms** | 1,648 / 1,870 ms | 416 / 441 ms | [perf.json](m8-perf/perf.json) |

The control (Orders list, unchanged code) also got faster between the two runs, so part of the gain is the machine. Relative to the control, the Action Center p95 went from 2.04x to 1.50x, and the request waterfall shows the data requests starting about 265 ms earlier. The earlier figure of p95 993 ms (`8069188`) was measured on another day under different load. **The 1 s baseline is met; the 600 ms aspirational target is not (p95 661 ms).** One laptop only, not a hosted figure.

### 8.4 Closing gates

The application code (`apps/`, `packages/`, `prisma/`) is identical from `1b70e31` to `9ed098e`; the later commits change documentation, perf evidence and one E2E spec.

| Command | Commit | Passed | Failed | Skipped | Outcome |
|---|---|---:|---:|---:|---|
| `npm run build` + `npm run check:bundle` | `5ee4907` | — | 0 | — | PASS: 528.0 KiB raw, 164.9 KiB gzip of 560 KiB |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | `5ee4907` | — | 0 | — | PASS |
| `npm run test:unit` | `5ee4907` | 571 | 0 | 0 | PASS: scripts 26, contracts 25, API 294, web 226 |
| `npm run test:integration` (real PostgreSQL 18.6) | `5ee4907` | 328 | 0 | 1 | PASS (skip: opt-in `scale-m3` fixture) |
| `npm run security:audit` / `security:deps-reviewed` | `5ee4907` | — | 0 | — | PASS / 52 reviewed |
| `npm run openapi:check` | `5ee4907` | — | 0 | — | PASS: 114 paths, 126 operations |
| `npm run security:secrets` | `5ee4907` | — | 0 | — | PASS: 509 files, no findings |
| Demo T-072, Journey E | `5ee4907` | 2, 1 | 0 | 0 | PASS |
| E2E three engines, first run | `5ee4907` | 105 | 1 | 30 | FAIL: WebKit `returns.e2e.ts:60` exceeded the 30 s test budget; 2 later tests in that file did not run |
| WebKit `returns.e2e.ts` ×3 after F-M8-7 | `9ed098e` | 9 | 0 | 0 | PASS (journey 33.8–34.4 s) |
| E2E three engines, final run | `9ed098e` | 108 | 0 | 30 | PASS: Chromium 38 passed, 8 skipped · Firefox 38 passed, 8 skipped · WebKit 32 passed, 14 skipped · 0 failed (skips: opt-in capture specs, INT-WOO-V01 run separately, and on WebKit the keyboard-only journeys its Tab model cannot run) |

**F-M8-7 (P3, test budget).** The WebKit return journey (full lifecycle with 12 axe scans) takes 30–34 s on this machine, just over Playwright's 30 s default. The trace shows every step passing, including the last assertion, and no single wait near its own timeout. It failed in the same way on the build before the router change (`129f131`, 31.7 s), so it is not a regression. `9ed098e` gives this one journey a 60 s budget, as other long journeys in the suite already have; assertions and per-step timeouts are unchanged.

Not run in this closure: container run and image scan (D-4b), INT-WOO-V01 (last PASS on `f83a3c7`; no integration code changed since), SS recaptures (the fixes change only loading states), manual screen-reader pass and usability sessions.

### 8.5 Approvals and git state

- Local, not pushed: `1b70e31`, `a06923d`, `575737e`, `5ee4907`, `9ed098e` and the commit that adds this section, on `feature/m8-completion`.
- Needed, in order: (1) push these commits to `feature/m8-completion` (PR #12) and let CI run; (2) merge PR #11; check CI on the new `main`; retarget PR #12 to `main` and check that it shows only M8 commits, is mergeable and is green; (3) a separate approval to merge PR #12; then check both CI jobs on the resulting `main` commit.

### 8.6 Merged (post-merge verification)

| Step | Result |
|---|---|
| Push of the closing commits (owner: "Yes, push and merge #11") | `129f131..4575b0c` fast-forward; PR #12 CI run 45055272330 on `4575b0c`: both jobs SUCCESS |
| Merge PR #11 (merge commit, pinned to `66829af`) | `e58d1c6`; main CI run 45055296584: both jobs SUCCESS |
| Retarget PR #12 to `main` | 27 commits, none already on `main`, all files in M8 areas, MERGEABLE/CLEAN |
| Merge PR #12 (owner: "Yes, merge #12"; merge commit, pinned to `4575b0c`) | `975971e` (`975971e9aed6ea3da6e6a4a5369bfae6471432cd`); file tree identical to the tested `4575b0c` |
| Main CI on `975971e` | [run 45056602967](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45056602967): "Lint, types, unit, security, build" SUCCESS; "Integration (real PostgreSQL) and E2E" SUCCESS |
| Code on `main` | F-M8-5 and F-M8-6 (`1b70e31`), route-focus test fixes (`66829af`), Action Center route loading (`1b70e31`), demo mode and all M8 documents and evidence: present |
| Local demo on `975971e` | demo specs 5 passed, 1 skipped (opt-in timing): T-072 2/2, Journey E 1/1, the surfaces at six widths and SS-01…SS-12 with 0 axe or overflow findings; then a scripted dry run of the owner checklist on a freshly reset demo (Claude, not a human test): every task behaved as written, apart from two corrections to the demo guide (the conflict order is store order 9102 and its OrderBridge number changes per reset; Sahara has no open issues in the reset demo) |

Branches were not deleted. The human walkthrough is prepared as the [owner acceptance checklist](../OWNER_ACCEPTANCE_CHECKLIST.md); it is NOT RUN until a person does it.
