# Milestone M2 — Orders, manual entry, CSV import, orders workspace

- **Date and timezone:** 2026-11-08 to 2026-11-09, Africa/Cairo
- **Owner / implementer:** Product owner (repository owner) / Claude Code (Opus 5.5)
- **Authorization:** "ORDERBRIDGE — M2 IMPLEMENTATION AUTHORIZATION" (owner, 2026-11-08). M2 only.
- **Branch:** `feature/m2-orders-ingestion`, from `main` at `dafd4fc` (PR #1 merge; `main` CI run 42491089917 green). Evidence commits: `a6520e6` … `990a393` plus this report. **Nothing pushed. No PR. Nothing deployed.**
- **Machine:** Intel Core i7-13650HX (14 cores / 20 threads), 15.7 GB RAM, Windows 11 Home 10.0.26300; Node.js 24.19.0; npm 11.17.0; PostgreSQL 18.6 in container `orderbridge-db-1` (port 55432, databases `orderbridge_dev` / `orderbridge_test`); Playwright 1.64.1 with bundled Chromium 156.0.8078.4.
- **Status:** **TESTED locally.** GitHub CI has **not run** on this branch (not pushed). This is a self-report by the implementer; the [final review](M2_FINAL_REVIEW.md) is a self-review, not an independent audit.

Status words (CLAUDE.md §11): PASS = criterion met with the evidence named; PARTIAL; FAIL; BLOCKED; NOT TESTED; DEFERRED (out of M2 by the approved plan).

## 1. Acceptance criteria

### Phase 0–2: pre-flight, plan, database

| Criterion | Evidence | Result |
|---|---|---|
| Work on a feature branch, not `main`; existing branches kept | `feature/m2-orders-ingestion`; `main`, `m1-foundation`, `m1-release` untouched | PASS |
| Scoped plan for US-011 … US-017 | [M2_PLAN.md](M2_PLAN.md) (commit `a6520e6`), interpretations M2-D1…D7 | PASS |
| Tenant-scoped data | `workspace_id` on every new table; composite `(workspace_id, id)` keys and FKs; external identity unique per workspace and source; isolation tests below | PASS |
| Integer money, never floats | `bigint` minor units in DB; decimal strings in JSON; shared exact parser `packages/contracts/src/money.ts`; ESLint bans `Number`/`parseFloat`/`Math` in money files; DB checks | PASS |
| Migration from empty DB and upgrade from M1 with data | Every integration run migrates an empty DB. Upgrade check: new DB `orderbridge_m2_upgrade_check`, M1 migration + 8 M1 tables of fictional rows, then M2 in 577 ms; M1 row counts unchanged ([06 §4.2.1](../06_DATABASE_ERD.md)) | PASS |

### Phase 3: manual orders (US-011, FR-011)

| Criterion | Evidence | Result |
|---|---|---|
| EGP 1,000.00 stored as 100000 minor units | `orders.test.ts` (unit) "EGP 1,000.00 is exactly 100000 minor units, in every accepted spelling"; `orders.int.test.ts` "stores EGP 1,000.00 as exactly 100000 minor units…"; web `orders.test.tsx` sends `unitPriceMinor: '100000'`; E2E checks the displayed EGP 1,000.00 | PASS |
| A third decimal is refused, never rounded | unit "never rounds"; web test: refused without an API call, focus on the error summary | PASS |
| Double submit creates one order | `orders.int.test.ts` "a double submit with one Idempotency-Key creates exactly one order (T-039)"; web test: one POST however often Save is pressed; E2E double-click → 1 POST | PASS |
| Full vertical slice (UI → validation → API → auth → service → transaction → audit → UX → tests) | Create, edit (draft), transitions, notes: each writes history/revision + audit + outbox in one transaction; tests at all levels below | PASS |
| Server rejects bad input even without the UI | `orders.int.test.ts` "rejects bad quantities, decimal money, foreign currency and impossible discounts on the server"; "the database refuses what the API refuses" | PASS |

### Phase 4: CSV import (US-012, FR-012)

Reference file: 200 rows = 195 valid + 3 invalid + 2 duplicate rows (both copies of one repeated order ID; DR-035).

| Criterion | Evidence | Result |
|---|---|---|
| Preview persists no orders | `imports.int.test.ts` "preview reports the counts and reasons and creates no orders…"; E2E: API shows 0 CSV orders before commit | PASS |
| Preview counts 200 / 195 / 3 / 2 | same tests; E2E; screenshot `import-preview-1440.png` | PASS |
| "Import valid rows only" creates exactly 195 orders and an error report | same int test; E2E imports 195, shows "5 rows were not imported", downloads the report (contains the 5 bad IDs, not a valid one) | PASS |
| All-or-nothing mode | `imports.int.test.ts` "all-or-nothing refuses the whole file and creates nothing…"; web test: the mode blocks the import button | PASS |
| Encoding and BOM | `csv-import.test.ts` detects UTF-8, UTF-8-BOM, Windows-1256 and strips the BOM; `imports.int.test.ts` Windows-1256 upload; wrong encoding reported | PASS |
| Quoting | `csv-import.test.ts` quotes, doubled quotes, embedded delimiters and line breaks, CRLF; unterminated quotes are file errors | PASS |
| Limits | 5 MB, 5,000 rows, 50 columns, 2,000 chars/cell: unit cap tests; int "too many rows", oversize, binary, wrong content type | PASS |
| Formula-injection-safe export | `csv-import.test.ts` "prefixes formula-like cells with an apostrophe…"; int "…stores formula-like text as text and neutralizes it on export" | PASS |
| Repeated uploads | int "re-uploading the same file is flagged; a changed file imports only new order IDs and never overwrites"; E2E re-import shows "already imported", ready 0, import button disabled | PASS |
| Concurrent commits | int "two concurrent confirmations import once…"; "two different files with overlapping order IDs committed at once never create a duplicate order" | PASS |
| Network loss during commit | int: a retried confirm with the same key replays the result; web test: a retry after a dropped connection reuses the key and shows the retry note. A real browser offline test was **not** run | PASS (API + component level) |
| Stale preview cannot be committed | int "a stale preview cannot be committed after a newer preview (409 VERSION_CONFLICT)" | PASS |
| Uploaded content never executed | Parser only decodes and splits strings (`csv.ts` header); binary rejected by magic bytes | PASS |

### Phase 5: UI

| Criterion | Evidence | Result |
|---|---|---|
| List: server filters | web test asserts the query string; int list filter tests | PASS |
| List: stable cursor pagination, page size 50 | int "…pages with a signed, filter-bound cursor"; scale test (5,000 orders, every order once, deterministic, stable while new orders arrive); E2E 1440 px: 50 then 100 of 196 via "Load more" | PASS |
| List: accessible states | Loading status, empty state (screenshot `orders-empty-1440.png`), count announcement; axe clean in E2E. Orders **error** state rendering has no dedicated test | PARTIAL |
| List: column visibility | Implemented (Radix menu; phone and source hidden by default). **No test** exercises the menu | NOT TESTED |
| Mobile: cards by default, optional table, no overflow | E2E at 390 px: cards, "More filters" collapse, table toggle in a labelled scroll region, no page overflow; order screens at 320–1920 px with no page overflow | PASS |
| Detail: masked PII, items, money breakdown, timeline, notes, authorized actions, conflict messages | web tests (VIEWER masked, no actions; reveal; version conflict; reason required); E2E create/edit/confirm/note/timeline/reveal; screenshots `order-detail-1440/390.png` | PASS |
| Create order form | web + E2E; screenshots `order-form-mismatch-1440.png`, `order-form-390.png` | PASS |
| Import wizard | E2E reference journey; web tests; 4 screenshots | PASS |
| No fabricated shipment, return, COD or exception records | None created or shown; the money panel says these come in later milestones; `hasOpenException`/carrier filters return 422 until M3 | PASS |
| Keyboard-only use of the M2 screens | Focus management unit-tested (error summary, new item, step headings); axe clean. **No keyboard-only Playwright journey** for M2 screens | NOT TESTED |
| 200 % / 400 % zoom | E2E emulates the equivalent CSS widths (320 px etc.), not browser zoom | PARTIAL |
| Screen reader manual sample, RTL layout | Not run for M2 | NOT TESTED |
| UI UX Pro Max (plan) and Impeccable (review) | See [M2_FINAL_REVIEW.md](M2_FINAL_REVIEW.md) §3. Impeccable ran in "launcher unavailable" mode (A-1), so its detector did not run | PARTIAL |

### Phase 6: security

| Criterion | Evidence | Result |
|---|---|---|
| Authentication on every route | `access.int.test.ts` "refuses every non-public route without a session (401)" | PASS |
| Workspace isolation / IDOR | `orders.int.test.ts` "a member of A cannot read, change, note or reveal B's orders and customers by id"; import isolation; E2E outsider: "Page not found" in UI, 404 from API | PASS |
| RBAC on the server | route inventory (34 paths / 38 operations) + 5-role matrix; "enforces write permissions on the server for every role (negative matrix)" | PASS |
| VIEWER and FINANCE never receive disallowed contact details, whatever the frontend shows | `orders.int.test.ts`: list, detail and timeline payloads of **all 5 roles** contain neither the full phone nor the street; reveal 403 for SUPPORT_AGENT, FINANCE, VIEWER; phone-suffix search 403 for them | PASS |
| Audited reveal | 2 audit rows for 2 reveals, no values in them; `Cache-Control: no-store`; per-user rate limit (refused reveal neither returned nor audited; test fails when the limiter is removed) | PASS |
| No PII in logs | "never logs customer names, phones or addresses" | PASS |
| Idempotency and authorization not frontend-only | All the above are API/DB tests | PASS |

### Phase 7: tests

| Criterion | Evidence | Result |
|---|---|---|
| Unit, real-PostgreSQL integration, API, frontend, Playwright | §5 | PASS |
| Playwright: create / view / edit / history | `orders.e2e.ts` test 1 | PASS |
| Playwright: import, reject invalid, re-import without duplicates | test 2 | PASS |
| Playwright: cross-workspace denial | test 6 | PASS |
| Playwright: responsive | tests 3, 4, 5 | PASS |
| Scale ≥ 5,000 fictional orders | `scale.int.test.ts`: 3,000 + 2,000 orders in 2 workspaces through the real import path | PASS |

### Phase 8: debt

| Item | Evidence | Result |
|---|---|---|
| R-7 `TRUST_PROXY` | `parseTrustProxy` (hop count, loopback/linklocal/uniquelocal, IP/CIDR list; `true` refused; value never echoed); `config.test.ts`; docs/11 §2, `.env.example` | PASS (`15d6c4c`) |
| R-8 unused `isAppError` | removed | PASS |
| R-9 duplicate UUID regex | `z.uuid()` only | PASS |
| Stale M1 readiness doc | status note, superseded marks, new §15 with merge and CI facts read from GitHub | PASS (`c23111f`) |
| E-6 P2-2 audit table on phones | shared `DataTable`; E2E at 360 px lists every field, no overflow, axe clean | PASS (`51ce381`) |
| E-6 P2-4 609 kB bundle | initial JS 504 KiB raw / 158 KiB gzip (entry + modulepreload); zod in a lazy chunk; `npm run check:bundle` in CI (budget 560 KiB) | PASS (`336ed90`) |
| E-1, E-2, E-4 | **Not touched; still open** | OPEN (by instruction) |

### Phase 9–10: gates, docs

Gates: §5. Docs: [06 §4.2.1](../06_DATABASE_ERD.md), [07 §3.3.1](../07_API_CONTRACTS.md), [09 §9](../09_SECURITY_THREAT_MODEL.md), [12 M2 updates](../12_RISK_REGISTER.md), [18 DR-028…DR-035](../18_DECISION_REGISTER.md), [traceability](../REQUIREMENTS_TRACEABILITY.csv) (14 M2 rows: 7 TESTED, 7 PARTIAL). PR to `main`: **not created** (needs owner approval).

## 2. Implemented

- **Orders:** manual create (DRAFT), draft edit, list, detail, timeline, notes, status transitions O1–O8 and O12; O9–O11 and O13 refused with 409 until shipments exist (M3).
- **CSV import:** upload → encoding/columns → preview → confirm (two modes) → result with error report; discard; resume by `?batch=`.
- **Customers:** masked contact details for every role; audited, rate-limited reveal for OWNER and OPERATIONS_MANAGER.
- **Web:** Orders nav item enabled; list (filters, cards/table, columns, load more), detail, create/edit, import wizard; lazy-loaded routes.

## 3. Files and modules

- **Database:** `prisma/schema.prisma`, `prisma/migrations/20261108120000_m2_orders_ingestion/migration.sql`
- **Contracts:** `packages/contracts/src/{orders,imports,money}.ts`, `problem.ts` (`ILLEGAL_TRANSITION`), `package.json` (`sideEffects: false`)
- **API:** `apps/api/src/modules/orders/{routes,service,state-machine,money,csv,import-rows,import-service,index}.ts`, `apps/api/src/modules/customers/{routes,service,phone,index}.ts`, `apps/api/src/app.ts` (reveal limiter, `isUuid`), `config.ts` (`TRUST_PROXY`, reveal limit), `http/idempotency.ts`, `openapi/` → `docs/api/openapi.json`
- **Web:** `apps/web/src/pages/orders/{api,OrdersListPage,OrderDetailPage,OrderFormPage,ImportWizardPage}.tsx`, `components/{DataTable,ui}.tsx`, `pages/workspace.tsx`, `router.tsx`, `layout/nav.ts`, `i18n/en.ts`
- **Tests:** `apps/api/test/unit/{orders,csv-import,config}.test.ts`, `apps/api/test/integration/{orders,imports,scale}.int.test.ts`, `apps/api/test/fixtures/orders.ts`, `apps/web/src/pages/orders/orders.test.tsx`, `e2e/orders.e2e.ts`, `e2e/screenshots-m2.e2e.ts`, `e2e/support/server.mjs`
- **Scripts/CI:** `scripts/check-bundle.mjs` (+ test), `package.json` `check:bundle`, `.github/workflows/ci.yml` budget step

## 4. Migrations and endpoints

**Migration** `20261108120000_m2_orders_ingestion`: 10 new tables, 25 checks, 3 append-only triggers + 2 guard triggers, tenant-scoped unique indexes, least-privilege grants. No M1 object changed. Details: [06 §4.2.1](../06_DATABASE_ERD.md).

**Endpoints** (all under `/api/v1/workspaces/{workspaceId}`):

| Method | Path | Permission |
|---|---|---|
| GET / POST | `/orders` | `order.read` / `order.create` (IK) |
| GET / PATCH | `/orders/{orderId}` | `order.read` / `order.create` (draft, `expectedVersion`) |
| GET | `/orders/{orderId}/timeline` | `order.read` |
| POST | `/orders/{orderId}/transitions` | `order.transition` (IK, `expectedVersion`) |
| POST | `/orders/{orderId}/notes` | `note.create` (IK) |
| POST | `/customers/{customerId}/reveal` | `customer.pii.reveal` (audited, `no-store`, rate limited) |
| POST | `/imports` | `order.import` (IK, raw `text/csv`) |
| GET | `/imports/{batchId}`, `/imports/{batchId}/rows`, `/imports/{batchId}/error-report` | `order.import` |
| POST | `/imports/{batchId}/preview`, `/commit` (IK), `/discard` | `order.import` |

Differences from docs/07: [07 §3.3.1](../07_API_CONTRACTS.md).

## 5. Actual test and gate results (local only)

Run on the machine above against `orderbridge_test`. Code is unchanged since `b62cb4e`; commits after it change documentation only.

| Command | Result | Code state |
|---|---|---|
| `npm run test:unit` | scripts 5/5; contracts 5/5 (1 file); API 91/91 (6 files); web 53/53 (5 files) | = `336ed90` |
| `npm run test:integration` (real PostgreSQL 18.6) | **93/93** passed, 8 files, 35.7 s (an earlier 91-test run took 67.5 s) | = `b62cb4e` |
| `npx playwright test` | **17 passed, 2 skipped** (the two opt-in screenshot captures), 1.3 min | = `336ed90` |
| `npm run typecheck` | pass (contracts, api, web) | = `b62cb4e` |
| `npm run lint` (`--max-warnings=0`) | pass | = `b62cb4e` |
| `npm run format:check` | pass | = `b62cb4e` |
| `npm run openapi:check` | "OpenAPI up to date (34 paths / 38 operations)" | = `336ed90` |
| `npm run security:secrets` | 209 files, no findings | = `336ed90` |
| `npm run security:deps-reviewed` | 51 direct dependencies, all pinned and reviewed | = `336ed90` |
| `npm run security:audit` (`--audit-level=high`) | pass; **10 moderate** advisories in the dev-only ESLint chain (`minimatch`), see R-012 | = `336ed90` |
| `npm run build` | pass | = `336ed90` |
| `npm run check:bundle` | initial JS 504.0 KiB raw / 158.0 KiB gzip (budget 560 KiB) | = `336ed90` |
| Mutation check | reveal limiter removed from route → new test fails (expected 429, got 200); file restored | — |
| GitHub Actions | **NOT RUN** (branch not pushed) | — |

**Performance (indicative, single local run each, not a benchmark):**

| Measurement | Run 1 | Run 2 | Target |
|---|---|---|---|
| Commit 3,000-row import | 4,094 ms | 3,348 ms | — |
| Commit 2,000-row import | 3,572 ms | 2,349 ms | — |
| Order list page (100 rows) p95 over 30 pages | 183 ms | 103 ms | assertion < 1,000 ms |
| Preview of a 5,000-row file (NFR-003) | — | 1,826 ms | ≤ 30 s |

## 6. Journeys verified in a real browser

1. Owner creates a manual order (double-click saves once), sees EGP 1,000.00, edits the draft, confirms it, adds a note (HTML shown as text), sees the timeline, reveals contact details. axe clean.
2. Owner imports the 200-row reference CSV: preview 200/195/3/2, nothing created before commit, 195 imported, error report downloaded, re-import adds nothing.
3. Orders list at 390 px (cards, collapsed filters, table toggle) and 1440 px (50 → 100 of 196). axe clean.
4. Order screens at 320, 360, 390, 640, 768, 1024, 1440, 1920 px without page overflow.
5. Audit log at 360 px lists every field; 1440 px table. axe clean.
6. A member of another workspace gets "Page not found" and API 404s.

Screenshots: [m2-screenshots/](m2-screenshots/) (11 PNGs; `metadata.json`: commit `eea94f9`, clean tree, Chromium 156.0.8078.4, fictional data). Order screens have not changed visually since; the audit-log phone layout (`51ce381`) has E2E evidence but no screenshot.

## 7. Deviations, failures and blockers

- **Proposed decisions, built but not approved:** DR-028 … DR-035 (upload transport, totals rule, draft edits, one row per order, phone search scope, order numbers, mapping profiles deferred, duplicate-row rule and unpaginated timeline).
- **Deferred to M3+ by plan:** shipment-dependent transitions, `hasOpenException`/carrier filters, timeline entries for shipments/returns/COD, SUPPORT_AGENT scoped reveal, mapping profiles.
- **Failures fixed during M2** (no test weakened): E2E sign-in race (wait for session); shared auth rate limit exhausted by the E2E suite (raised in the E2E server only; the limit itself is tested at 3); `TRUST_PROXY` accepted `1.5`; raw field codes in the timeline; dirty-tree screenshot metadata.
- **No blockers.**

## 8. Open items

See [M2_FINAL_REVIEW.md](M2_FINAL_REVIEW.md) §5.

## 9. Recommendation

M2 acceptance criteria are met locally except the NOT TESTED and PARTIAL rows above, none of which is a security or money criterion. **STOP.** No push, PR, merge, deploy or M3 work without owner approval.
