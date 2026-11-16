# Milestone M6 — WooCommerce integration and failed-job console

| | |
|---|---|
| Date | 2026-11-16, Africa/Cairo |
| Authorization | "ORDERBRIDGE — RESUME FINAL COMPLETION" (owner, 2026-11-15); decisions D-1…D-4 approved as listed ("Approve as listed", 2026-11-15) |
| Branch | `feature/m6-woocommerce` from `main` `a786d44` (PR #7 merge, main CI 43741030157 green); pushed with the owner's approval, PR #8, merged as `4a7c7ba` on 2026-11-16 |
| Plan, decisions | [M6_PLAN.md](M6_PLAN.md); DR-016 and DR-053 APPROVED 2026-11-15; DR-054 (a)–(s) as built, **APPROVED** 2026-11-16 with the merge ([18](../18_DECISION_REGISTER.md)) |
| Machine | i7-13650HX (20 logical processors), 15.7 GB RAM, Windows 11 Home, Node v24.19.0, PostgreSQL 18.6 in Docker (`orderbridge-db-1`), Chromium bundled with Playwright 1.64.1; local WooCommerce 11.3.0 in Docker for INT-WOO-V01 only |

Demo scope only: fictional data, a local test database and a local WooCommerce. Nothing here is evidence of production readiness or of behaviour on a merchant's real store.

## 1. Acceptance criteria

### Stories and requirements (US-041 … US-045, FR-045 … FR-049)

| Requirement | Evidence | Status |
|---|---|---|
| FR-045 / US-041 connect a store: SSRF-checked address, read-only test call, secrets encrypted and never returned, audited, first backfill queued | "tests read access, stores secrets encrypted, never returns them, audits and queues a backfill"; "refuses keys the store rejects, a store that redirects, and a second copy of the same store"; T-031 unit tests; E2E connect form; INT-WOO-V01 step 1 | PASS |
| FR-046 / US-042 webhook receiver, the 9 steps of docs/08 §3; inbox processor into the O2 order path | T-021 … T-027, T-032 (docs/10 §3.2.1); `m6-processor.int.test.ts` (16 tests); INT-WOO-V01 O-2 … O-8 | PASS |
| FR-047 / US-043 backfill: cursor with overlap, paging, 20-page cap, scheduler, Retry-After, backoff, credential errors | T-028, T-029 (`m6-backfill.int.test.ts`, 7 tests; unit client tests incl. the total timeout); INT-WOO-V01 O-9 | PASS |
| FR-048 / US-044 failed-job console: search, sanitized detail, retry, discard with reason, audited | T-030 (`m6-jobs.int.test.ts`, 7 tests); web tests; E2E not run on this screen with a failed job (see §6) | PASS |
| FR-049 / US-045 health: last webhook, last sync, failures in a row, credential status (never values), 7-day inbox counts, disable warning | "lets operations managers read health but not manage…"; web "shows health, counts and the webhook URL; never a secret"; "warns about refused keys and repeated failures" | PASS |

### Integration with M1–M5

| Item | Evidence | Status |
|---|---|---|
| Storefront orders use the M2 order path (customer, items, piasters, history, revision, audit, outbox) | "creates one CONFIRMED order with exact amounts, customer, items, history, revision and audit" | PASS |
| Separate state machines: store status never overwrites shipment, return or COD state; `completed` never means FULFILLED without a picked-up shipment | storefront conflict tests (D-1); F-1 | PASS |
| COD amounts are never changed by a store edit (recorded, flagged `STOREFRONT_CONFLICT`) | "records an items/amount edit as a revision and STOREFRONT_CONFLICT; COD amount unchanged" | PASS |
| `SYNC_FAILURE`, `STOREFRONT_CONFLICT`, `UNMAPPED_STATUS` in the Action Center | backfill and processor tests read the exceptions | PASS |
| Order timeline shows what the store sent (F-4) | API and web timeline tests | PASS |
| Navigation and permissions: Integrations no longer "Planned"; OWNER manages, OPERATIONS_MANAGER reads health and works the jobs console | `access.int.test.ts` route inventory (113 operations); web nav and role tests | PASS |

### Tests named in the plan

T-021 … T-032: **all PASS**, mapped one by one in [docs/10 §3.2.1](../10_TEST_STRATEGY.md). INT-WOO-V01: **DONE (local)**, [M6_INT_WOO_V01.md](M6_INT_WOO_V01.md).

## 2. Implemented

- **API** (`apps/api/src/modules/integrations`): connect, rotate, disable, health and inbox read model (`service.ts`, `routes.ts`); signed webhook receiver on a raw-body route (`webhook.ts`); inbox processor (`processor.ts`) into `orders/storefront.ts` (DR-016 mapping, revisions, conflicts); WooCommerce REST client with pinned transport and OAuth 1.0a for the development origin (`woo-client.ts`); SSRF guard (`ssrf.ts`); AES-256-GCM secret box with key versions (`secret-box.ts`); backfill job with cursor and scheduler (`backfill.ts`); WooCommerce order normalizer and governorate names (`woo-order.ts`).
- **Jobs** (`apps/api/src/modules/jobs`): poison jobs quarantined at once; console search, detail, retry and discard.
- **Web** (`apps/web/src/pages/integrations`): stores list with health, connect form, store detail with inbox, failed-jobs console; strings in a lazy bundle (`en-integrations.ts`).
- **Database:** three additive migrations, `20261115150000_m6_job_status_discarded`, `20261115150100_m6_integrations` (integrations, secrets, inbox, sync cursors, customer storefront IDs, grants, immutability triggers) and `20261116090000_m6_inbox_signature` (which secret verified each delivery). Earlier migrations unchanged. As built: [06 §4.6.1](../06_DATABASE_ERD.md).
- **Local check tooling** (`tools/woocommerce-local`): Docker Compose store on 127.0.0.1, setup script, test-only mu-plugin; opt-in spec `e2e/woocommerce-local.e2e.ts`.

## 3. Endpoints

101 paths / 113 operations (M5: 89 / 101). As built: [07, "As built in M6"](../07_API_CONTRACTS.md).

## 4. Security

[09 §14](../09_SECURITY_THREAT_MODEL.md): every row TESTED except payload retention (PARTIAL: NFR-011 not built, M7) and HTTPS with Basic auth against a real store (NOT RUN).

## 5. Actual test and gate results

### 5.1 Gates

Run on the machine above, on the tree committed as `202e5ff` (slice 10 and the review fixes).

| Gate | Command | Result |
|---|---|---|
| Format | `npm run format:check` | PASS — the first run flagged one file with Windows line endings (written by an editing script); converted to LF and re-run: PASS |
| Lint | `npm run lint` | PASS, 0 warnings (`--max-warnings=0`) |
| Typecheck | `npm run typecheck` | PASS |
| Unit | `npm run test:unit` | PASS — scripts 5/5, contracts 25/25, API 255/255, web 170/170; 0 failed, 0 skipped |
| Integration (real PostgreSQL 18) | `npm run test:integration` | PASS — 241 passed, 1 skipped (opt-in M3 scale fixture), 0 failed (20 files, 323 s). A first run, made while another formatting command ran on the machine, failed one timing check in `scale.int.test.ts` (list-page p95 2,166 ms against 1,000 ms); the file passed alone and the whole suite passed when re-run with nothing else running. Not counted as a pass on its own |
| OpenAPI drift | `npm run openapi:check` | PASS — 101 paths / 113 operations |
| Secret scan | `npm run security:secrets` | PASS — 400 files, no findings |
| Dependency review | `npm run security:deps-reviewed` | PASS — 51 direct dependencies, no new dependency in M6 |
| Vulnerability audit | `npm run security:audit` | PASS — 0 high or critical; 9 moderate in the dev-only ESLint chain (R-012, unchanged) |
| Build | `npm run build` | PASS |
| Bundle budget | `npm run check:bundle` | PASS — 554.8 KiB raw / 172.5 KiB gzip of 560 KiB (R-031: 99.1 %) |
| E2E | `npx playwright test` after the build (Playwright 1.64.1, bundled Chromium) | PASS — 34 passed, 7 skipped (opt-in screenshot specs M1–M6 and INT-WOO-V01), 0 failed, 1.7 min |

### 5.2 Mutation checks (tests prove the rule, not only the happy path)

Each rule was broken on purpose in the source, the named test was run, and the file was restored.

| Rule broken on purpose | Test that failed | Restored |
|---|---|---|
| Store total timeout removed (timer not armed), two variants | unit "gives up on a store that accepts the request and never finishes (T-029 timeout)" | Yes |
| Health tile label back to "Waiting" (F-3) | web "shows health, counts and the webhook URL; never a secret" | Yes |
| Timeline `storeRevision` not sent by the API (F-4) | API `m6-processor` items/amount edit test | Yes |
| Web timeline ignores `storeRevision` (F-4) | web "says what the store sent; store revisions are never shown as draft edits (M6)" | Yes |
| Backfill time budget disabled (F-8) | "a slow store: the run stops at its time budget, inside the job lease, and is continued" (`OK:4` instead of `PARTIAL:3`) | Yes |
| Discard hook not wired (F-9) | "discarding a stopped inbox job closes its inbox row (IGNORED, JOB_DISCARDED)" | Yes |
| Inbox records `CURRENT` for every delivery (F-10) | "keeps the previous webhook secret valid for the grace window only" | Yes |
| SSRF ranges back to the previous list (F-11) | 6 of the 7 new unit cases (local-use NAT64 was already refused) | Yes |
| Earlier slices | slice 5 processor 7/7, slice 6 backfill 9/9, slice 7 jobs console 9/9 killed (recorded in [PROJECT_COMPLETION_PROGRESS](../PROJECT_COMPLETION_PROGRESS.md) when each slice was committed) | Yes |

### 5.2.1 Consolidated review

One review of `a786d44...HEAD` with the working tree (high effort, 10 findings). Fixed with tests: F-8 … F-12 above, plus the access-pipeline comment moved back to `runRoute` and one shared parser for the store id and modified time (`wooResourceFacts`, unit-tested) in place of two copies. Recorded, not fixed: offset paging can skip an order edited mid-run (R-040), phone matching takes over another person's name and address (R-041), any 403 is read as refused keys (R-042).

### 5.3 Defects found and fixed during M6 verification

| # | Defect | Found by | Fix |
|---|---|---|---|
| F-1 | A storefront `completed` on an order OrderBridge held stayed `ON_HOLD` | INT-WOO-V01 | Hold released to the previous status, never FULFILLED; processor test (fails without the fix) |
| F-2 | Governorate stored as the WooCommerce code (`EGC`) | INT-WOO-V01 | 27 codes mapped to names for Egypt; unit tests and the real 11.3.0 fixture |
| F-3 | Health tile labelled "Waiting" showed the total received (4 waiting shown, 0 waiting in fact) | Evidence screenshots | Label "Received"; web test reads each tile (fails with the old label); contract comment |
| F-4 | Order timeline showed store revisions as "Draft edited:" with an empty field list | Evidence screenshots | Timeline entries carry `storeRevision` (kind, store status, unapplied changes); web shows "Received from the store" / "Store update" / "Store changed …; not applied"; API and web tests (both fail with the fix removed) |
| F-5 | Copyable values (webhook URL, secret) scrolled sideways, unreachable for keyboard users | E2E (slice 8) | Values wrap (`break-all`) |
| F-6 | T-029 measured the backoff against a later wall-clock read, so it failed under full-suite load | Full integration run | Delay measured from the failure itself (`runAt − updatedAt`, exact) |
| F-7 | No test exercised the store timeouts (T-029 "timeout") | Docs mapping | Unit test: a store that sends headers and stalls is abandoned at exactly 30 s (`TIMEOUT`, transient) |
| F-8 | A backfill on a slow store (20 pages × 30 s) could outlive the 5-minute job lease, so a second worker could run it at the same time | Consolidated review | Each run stops after 2 minutes and is continued like a `PARTIAL` run (DR-054 p); integration test with a slow store (fails without the budget) |
| F-9 | Discarding a stopped inbox job left its inbox row `RECEIVED` for ever | Consolidated review | The discard closes the row `IGNORED` / `JOB_DISCARDED` in the same transaction (DR-054 q); integration test (fails with the hook unwired) |
| F-10 | The inbox did not record how a delivery was verified (CLAUDE.md §6 "signature-verification metadata") | Consolidated review | `signature_key` `CURRENT` / `PREVIOUS`, immutable (DR-054 r); grace-window and trigger tests |
| F-11 | The SSRF guard let IPv4-compatible (`::7f00:1`), 6to4 (`2002:7f00:1::1`) and Teredo addresses through | Consolidated review | Ranges refused (DR-054 s); 6 new unit cases fail on the old list |
| F-12 | DR-054 (a) said address edits are never applied; the code applies them to the customer (c) | Consolidated review | Wording corrected; the phone-match consequence recorded as R-041 |

### 5.4 GitHub CI

PR [#8](https://github.com/MohamedFawzy2004/orderbridge/pull/8), run 43834923450 on `1ed74b9`: **PASS** — "Lint, types, unit, security, build" (2m29s: unit 25 + 255 + 170, secret scan 400 files, OpenAPI 101 / 113, bundle 554.8 KiB) and "Integration (real PostgreSQL) and E2E" (6m12s: 241 passed, 1 skipped; E2E 34 passed, 7 skipped). Merged by the owner's approval as `4a7c7ba` on 2026-11-16. CI cannot run INT-WOO-V01 (no WooCommerce in CI).

## 6. Journeys verified in a real browser

| Journey | Spec | What it proves |
|---|---|---|
| Integrations empty state at 1440 and 390 px; connect form required fields; loopback store address refused on the field | `integrations.e2e.ts` (2 tests, axe) | Screens render, accessible, SSRF refusal shown next to the field |
| Real store: connect, signed webhooks, status mapping, backfill, auto-disable | `woocommerce-local.e2e.ts` (opt-in, local WooCommerce 11.3.0) | INT-WOO-V01, 1/1 passed locally ([evidence](M6_INT_WOO_V01.md)) |
| M1–M5 journeys | other specs | Unchanged |
| Evidence screenshots | `screenshots-m6.e2e.ts` (opt-in) | 10 images in [m6-screenshots/](m6-screenshots/) at 1440 and 390 px, captured 2026-11-16 05:39 UTC from a **clean checkout of `202e5ff`** after a fresh build (Chromium 156.0.8078.4, bundled with Playwright 1.64.1); `metadata.json` names browser, viewports, commit and data. Fictional workspace and store; a stand-in WooCommerce endpoint on localhost; webhook secrets and addresses masked. They show the F-3 and F-4 fixes ("Received 4"; "Received from the store (store status “processing”)") |

Not covered in a browser: a failed job in the console (covered by API and web tests only), manual screen-reader pass, manual RTL review of the new screens, real browser zoom, slow or offline network, browsers other than Chromium.

## 7. Deviations and decisions taken while building

DR-054 (a)–(s) in [18](../18_DECISION_REGISTER.md), **APPROVED** by the owner with the merge (2026-11-16). The ones a merchant would notice: store edits to items or amounts are flagged, never applied (a); a store cancel is blocked by any live shipment (b); `completed` releases an OrderBridge hold (e); disable is terminal and the store cannot be reconnected (m); payload retention is not built in M6 (o).

## 8. Open items

- R-037 / NFR-011: raw storefront payloads kept without limit; 30-day redaction needs a migration (M7).
- R-038: HTTPS with Basic auth and Action Scheduler delivery on a real store: NOT RUN; a pilot store needs its own check (docs/13).
- R-039: disable is terminal (V1.1 candidate: re-enable).
- R-031: initial bundle at 99.1 % of the 560 KiB budget (554.8 KiB); M7 has about 5.2 KiB of headroom.
- R-029: outbox relay throughput not re-measured with WooCommerce load (M7 performance work).
- Backoff has no jitter (DR-054 n).
- R-040: backfill offset paging can skip an order edited mid-run (keyset paging is the M7 fix candidate).
- R-041: a phone match takes over another customer's name and address; orders have no address snapshot (M7 fix candidate).
- R-042: any 403 from the store is read as refused keys and stops scheduled backfills until rotation.
- R-001 / DR-015: interviews not conducted; a real pilot stays gated.

## 9. Next

The owner's approval to push and open the PR; CI; owner's approval of DR-054 (a)–(s) and of the merge; main CI. Then M7.
