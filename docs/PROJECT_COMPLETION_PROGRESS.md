# OrderBridge — project completion progress

Resume file for the "FINAL PROJECT COMPLETION" authorization (owner, 2026-11-15). A new session reads this first and continues from **Next exact action**. Never restart completed work.

| | |
|---|---|
| Scope | Close PR #5 and PR #6, then M5 → M6 → M7 → M8. Nothing after M8. ClientFlow is out of scope |
| Current milestone | M8 — completeness audit, demo, documentation, release passport ("Complete the project properly" brief, 2026-11-21) |
| Branch / worktree | `feature/m8-completion` (local, stacked on `fix/route-focus-test-race` `66829af`, from main `4fe134a`) in `D:\Projects\OrderBridge` |
| Last completed commit | see `git log -1` on the branch; merges below |
| Updated | 2026-11-21 |

## 1. Approvals given (2026-11-15, one consolidated request)

| Item | Decision |
|---|---|
| Merge order | PR #6 first, then main merged into PR #5, CI green on the new head, then PR #5; merge commits only |
| UI decisions (PR #5, CONTROL_TOWER.md §5) | All four approved: Overview is the interim SCR-04; KPI-01…08 built in M7; aggregate endpoint deferred to M7 if measured; geographic map deferred until reliable, privacy-reviewed location data exists. Premium UI direction frozen after PR #5 |
| DR-004 | EGP only; other currencies → `CURRENCY_MISMATCH`, no FX |
| DR-006 | Approver ≠ importer (OWNER or FINANCE); one-person workspaces need a second member |
| F-04 | `settlement_status` counts finalized batches and finalized adjustments only; `provisional_status` also counts committed batches; UI labels provisional |
| F-05 | New derived status `EXPECTATION_UNKNOWN`; never COMPLETE; blocks submit |
| F-29 | `disputed_at` on statement lines; KPI-05 excludes disputed lines |
| Fee model | `COLLECT_FULL_DEDUCT_FEES` only: fixed fee + percent of COD in basis points, half-up; failed-delivery fee, VAT and other deductions → `UNCONFIGURED_DEDUCTION` |
| Parsing | Integer piasters; > 2 decimals = row error (no rounding mode in M5); absent ≠ zero |

## 2. Merges

| PR | Merge commit | main CI |
|---|---|---|
| #6 SEC-003 throttle slot fix | `a4a77e1` (2026-11-15 07:30 UTC) | run 43690241499 — success |
| #5 Hybrid Premium Control Tower UI | `f5f542d` (2026-11-15 07:37 UTC; PR head `a769dda`, CI 43690263715 green) | run 43690774938 — success |
| #7 M5 COD reconciliation | `a786d44` (2026-11-15 17:25 UTC; PR head `ddebf67`, CI 43735619510 green) | run 43741030157 — success |
| #8 M6 WooCommerce integration | `4a7c7ba` (2026-11-16 13:51 UTC; PR head `1ed74b9`, CI 43834923450 green) | run 43879768222 — success |
| #9 M7 hardening | `8b3984d` (2026-11-20 09:08 UTC; PR head `f4d4681`, CI 44352785832 green) | run 44708251860 — **failure** (new advisory GHSA-7589-6fvf-x4pw) |
| #10 effect 3.22.1 override (GHSA-7589) | `4fe134a` (2026-11-21 14:35 UTC; PR head `69ca742`, CI 44913623928 green) | run 44914755258 — success |

## 3. Milestone checklist

- [x] PR #6 merged, main CI green
- [x] PR #5 merged, main CI green
- [x] M5 COD reconciliation ([plan](milestones/M5_PLAN.md), [report](milestones/M5_REPORT.md))
  - [x] Slices 1–10 built: migrations (3), rules, fee agreements, import, matching, decisions, review/SoD/finalize, adjustments, export, COD exceptions, refund proposals, web screens, E2E, docs
  - [x] Local gates green (M5_REPORT §5.1); T-001…T-020 and T-063 PASS (docs/10 §4.1)
  - [x] Committed on `feature/m5-cod`; evidence screenshots reviewed (found and fixed D-6 … D-8, M5_REPORT §5.3)
  - [x] Pushed (owner approval 2026-11-15); PR #7 opened; CI run 43734102266 on `9d4577f` green (M5_REPORT §5.4)
  - [x] Owner approved DR-052 (a)–(p) and the evidence push (2026-11-15)
  - [x] CI green on `ddebf67` (run 43735619510); owner approved merge; merged as `a786d44` (PR #7, 2026-11-15 17:25 UTC)
  - [x] Main CI on `a786d44` (run 43741030157) — success (both jobs: lint/types/unit/security/build; integration + E2E)
- [x] M6 WooCommerce integration ([plan](milestones/M6_PLAN.md), [report](milestones/M6_REPORT.md))
  - [x] Branch `feature/m6-woocommerce` from `a786d44`; plan written
  - [x] Owner approved D-1…D-4 (DR-016, DR-053), 2026-11-15
  - [ ] Slices 1–10 (M6_PLAN §3) — all commits local, nothing pushed
    - [x] 1–2 schema, secret box, SSRF guard, Woo client, normalizer (`d0e65fd`)
    - [x] 3–4 connection API and signed webhook receiver (`64d2c20`); fixed a double-counted rate limit found by T-043
    - [x] 5 inbox processor, storefront conflicts, unmapped status (`b9bd126`); 15 integration tests, 7/7 mutations killed
    - [x] 6 backfill with cursor, overlap, 20-page cap, Retry-After, CREDENTIAL_ERROR (`3392fc5`); 7 tests, 9/9 mutations killed; full integration suite 231 passed, 1 skipped (pre-existing skip)
    - [x] 7 failed-job console API, poison → QUARANTINED, T-030 (`86b0611`); 7 tests, 9/9 mutations killed
    - [x] 8 web screens (017ff4a) · [x] 9 INT-WOO-V01 (local, M6_INT_WOO_V01.md, `6b67813`) · [x] 10 docs 06/07/08/09/10/12/18, DR-054, traceability, OpenAPI, screenshots, [M6_REPORT](milestones/M6_REPORT.md); screenshots found F-3 (health tile label) and F-4 (store revisions shown as draft edits), both fixed with tests
  - [x] Consolidated review of `a786d44...HEAD` (10 findings): 7 fixed with tests (F-8 … F-12: backfill time budget, discarded inbox job, inbox `signature_key`, IPv6 SSRF ranges, DR-054 wording, plus a moved comment and a shared parser); 3 recorded as R-040 … R-042
  - [x] Full gates and E2E on `202e5ff` (M6_REPORT §5.1, all PASS); screenshots recaptured from a clean checkout of `202e5ff`
  - [x] Owner approved the push; PR #8; CI run 43834923450 green on `1ed74b9`
  - [x] Owner approved DR-054 (a)–(s) and the merge ("Approve and merge", 2026-11-16); merged as `4a7c7ba`
  - [x] Main CI on `4a7c7ba` (run 43879768222) — success (both jobs: lint/types/unit/security/build; integration + E2E)
- [x] M7 hardening, QA, performance, KPI-01…08, premium UI acceptance review (concepts 3 and 6)
  - [x] Pushed, PR #9, CI green on `f4d4681`; owner "Yes, merge" (2026-11-20); merged as `8b3984d`
  - [x] Main CI on `8b3984d` failed (GHSA-7589-6fvf-x4pw); owner "Yes, fix it"; PR #10 (`effect` override, DR-057, R-067), CI green; owner "Yes, merge #10"; merged as `4fe134a`; main CI run 44914755258 green ([M7_REPORT §10](milestones/M7_REPORT.md))
  - [x] Branch `feature/m7-hardening` from `4a7c7ba`; [plan](milestones/M7_PLAN.md) written (13 slices)
  - [x] Owner approved D-1 … D-6 as recommended ("Approve as listed", 2026-11-16; DR-055)
  - [x] Slice 1: `ob_worker` DB role (no identity tables; ACL drift test), SEC-014 / SEC-036 TESTED. `scale-m3` (`M3_SCALE=1`) passed under `ob_worker` (839 s); one earlier failure (0 of 600 DELIVERY_FAILED) did not reproduce and was not root-caused
  - [x] Slice 2: `GET WS/overview/kpis` (KPI-01…08, server-side, one REPEATABLE READ snapshot); 13 unit + 12 integration tests; 7 exclusion mutations, 6 caught (KPI-07 CANCELLED filter is redundant: the DB check forbids `closed_at` on cancelled returns)
  - [x] Slice 3: Overview KPI panel (definition, window, insufficient-data reason, RESTRICTED, period toggle, demo label); "Analytics — Planned" nav item removed; 13 new web tests. FR-051 PARTIAL until the T-073 performance run
  - [x] Slice 6: integration fixes (R-040 keyset backfill, R-042 403 classification, D-5 order address snapshot and name-checked phone match for R-041, R-033 replay command). Migration `20261118100000_m7_order_address`; `npm run worker:replay -w apps/api -- <consumer>`; reveal takes `?orderId=`. Mutations: 17 of 18 caught (keyset paging 1/1; R-042 4/4; address snapshot 10/10 after one gap found on the first pass got its own test; R-033 2/3, the survivor drops the `processed_events` filter of the replay and is masked by the job key and the delivery-time `processed_events` check, so it costs queue work, not a second proposal). INT-WOO-V01 re-run 2026-11-18 on local WooCommerce 11.3.0 with the slice 6 code: 1/1 passed (3.6 min), observations unchanged from M6 (statuses, unsigned ping, two deliveries per create, governorate name, backfill PROCESSED over OAuth 1.0a, auto-disable after 5 failures)
  - [x] Slice 7: D-6 CSV exports (FR-052) of orders, exceptions and returns: `GET WS/{orders|exceptions|returns}/export` with the screen's filters, at most 5,000 rows (more is 422 `EXPORT_TOO_LARGE`, never truncated), formula-safe writer (T-063), masked contact by default, `includeContact=true` on orders for OWNER/OPERATIONS_MANAGER, FINANCE refused, one `export.created` audit row with filter names only, per-user limit 20 per 15 min (in memory). Web: Export CSV on Orders (masked/full-contact menu), Action Center and Returns. Found and fixed R-056: the orders list counted items over the whole `order_items` table on every page; scale fixture list page p95 191 -> 68 ms, 5,000-row export 7,604 -> 786 ms (same machine, one run each). Mutations: 15 of 18 caught (the returns-tab gap found on the first pass got its own test); the 3 survivors are the opt-in role gate (unreachable over HTTP: both roles that may export may also reveal), the street line in masked mode (the masked header has no street column) and the anonymized-customer guard (anonymization already blanks phone, address and snapshot). The new E2E download test's axe scan found `aria-hidden-focus` (serious, 9 nodes) with the export menu open: Radix's modal menu sets aria-hidden on the page while its controls stay focusable; the export menu is now non-modal. The AppShell account and workspace menus use the same modal pattern and were never scanned open: check in slice 12. Gates 2026-11-18 on the commit's tree: format, lint, typecheck clean; unit 25 + 283 + 206 passed; integration 295 passed, 1 skipped (Woo local, opt-in); E2E 36 passed, 7 skipped (opt-in captures, Woo local); build OK; OpenAPI 113 paths / 125 operations, up to date; eager JS 556.9 / 560 KiB; secret scan 441 files clean; 51 direct dependencies pinned and reviewed
  - [x] Slice 8: performance (T-073) and bundle (R-031). The opt-in scale fixture (`M3_SCALE=1`) now also measures storefront webhooks during the worker drain, 300 returns, a 2,000-line COD statement, a 5,000-row preview, the three exports, the KPI endpoint, order detail/timeline and the Overview samples. Clean run 796 s: lists worst p95 67 ms (NFR-001), Action Center p95 138 ms (NFR-002, server side), preview 3.5 s (NFR-003); worker drain 537 s (R-029 stays OPEN, no target); details in [M7_PERFORMANCE](milestones/M7_PERFORMANCE.md). Eager JS 556.9 → 527.1 KiB (M3/M4 strings lazy via `i18n/operations.ts`, static guard test); E2E caught a label helper reading only the eager catalogue (raw codes in the issue drawer), fixed with a unit test. Browser end-to-end time at volume NOT RUN. Gates 2026-11-18 on the commit's tree: format, lint, typecheck clean; unit 25 + 283 + 210 passed; integration 295 passed, 1 skipped (Woo local, opt-in; scale fixture run separately); E2E 36 passed, 7 skipped (opt-in); build OK; OpenAPI 113 paths / 125 operations, up to date; eager JS 527.1 / 560 KiB; secret scan 444 files clean; 51 direct dependencies pinned and reviewed
  - [x] Slice 9: security hardening. Record-level BOLA test on every workspace route with Workspace B ids (T-034, `m7-bola`, mutation-checked); R-023 fixed: sign-in/MFA throttle and auth/reveal/export limits in PostgreSQL (`m7-throttle`: two instances, restart, burst, lease; mutation-checked); T-076 real production process start; HSTS/CSP/cookie flags from a production config; T-040 extended and error logs sanitized (R-058, found and fixed); compose container hardening (container run and Trivy NOT RUN: downloads need approval); `npm audit` fails on tooling-only advisories with no upstream fix (R-057, owner decision); R-032 deferred to V1.1
  - [x] Slice 10: recovery (NFR-009 PARTIAL, SEC-031 TESTED, SEC-030/SEC-037 PARTIAL, T-074 RUN). `npm run db:backup` (AES-256-GCM file, key outside the backup) and `npm run db:restore-drill` (authenticate first, new `*_restore_drill` DB, row md5/money sums/constraints/triggers/functions/indexes/migrations/grants compared, rights checked, dropped). PASS twice with 0 differences: dev DB (31 rows) and test DB after the scale fixture (369,491 rows; authenticate+restore 3.3 s); one flipped byte refused before any DB was created; upgrade rehearsal of the M7 throttle migration on the restored copy (only additions). Break-glass MFA reset SQL with a test (`m7-break-glass`, mutation-checked); incident runbook and privacy note written, not exercised (11 §4, §5, §6.2, §9). No backup schedule (no host), so RPO is not met by anything running
  - [x] Slice 11: cross-module journey E2E (`journey-m7.e2e.ts`, PASS) and INT-WOO-V01 re-run on local WooCommerce 11.3.0 (PASS, 2.1 min, missed order recovered by backfill). Found and fixed two spec defects: the invitation opened before the second sign-in landed; Woo `created`/`updated` arrive in either order (spec now asserts one PROCESSED, one IGNORED `SAME_REVISION`) (`78d0588`)
  - [x] Slice 12: premium UI acceptance from a clean checkout (`e2e/screenshots-m7.e2e.ts`, 68 PNGs, 0 findings): 31 axe scans clean, reflow at 200 %/400 %, keyboard, reduced motion, RTL smoke. Fixed: shell menus non-modal (axe aria-hidden-focus, mutation-checked), view-aware empty returns tab, order items as cards on phones (`cc759a3`, `31c5767`). Manual screen reader NOT RUN; RTL `<bdi>` for Arabic copy is a V1.1 item
  - [x] Slice 13: full gates on `31c5767` (all PASS except `npm audit`, R-057); clean-clone reproducible build (web dist byte-identical); KPI-01…08 verified against PRD §9; agent COD review (not independent): C-1 replay of a superseded resolution and C-2 KPI-05 duplicate/REJECTED lines fixed with tests, C-3 → owner decision K-1; agent security review NOT RUN (launch blocked); [M7_REPORT](milestones/M7_REPORT.md) with HB-1…HB-8 and GO/NO-GO
  - [x] Owner approved the M7 batch ("Approve as listed", 2026-11-18, DR-056). Done: K-1 KPI-05 per shipment (PRD §9 amended); R-057 audit gate with a reviewed, expiring allow-list; Firefox and WebKit installed and run (Chromium 37, Firefox 37, WebKit 31 passed + 6 keyboard-only skipped); agent security review (not independent): S-1 export step-up, S-2 anonymized draft edit, S-3 job error masking fixed with tests, W-1…W-4 as R-062…R-065; WebKit found R-066 (focus after navigation), fixed. Final gates in [M7_REPORT §3.1b](milestones/M7_REPORT.md). D-4b (Trivy 63,436,811 B image + 140,439,104 B database, base image 80,452,165 B) still needs the owner's go-ahead
  - [x] Slice 5: retention and anonymization (NFR-011, FR-054 TESTED; R-026, R-037 mitigated; new R-043). Migration `20261118090000_m7_retention`: one-way inbox redaction, import purge check, owner-rights purge functions for sessions and audit (fixed cut-offs, `EXECUTE` to `ob_worker` only), audit trigger allows only 24-month-old deletes. Daily worker sweep `retention`. `POST WS/customers/{id}/anonymize` (OWNER, step-up `policy`, idempotent) and an order-page dialog (lazy strings `en-privacy.ts`). 10 integration + 2 web tests; 12 of 14 mutations caught, the 2 survivors blocked by a second layer
  - [x] Slice 4: TOTP MFA (FR-010 TESTED, SEC-032 PARTIAL: no in-app reset). API: 7 routes, step-up `policy`/`always` in the pipeline, 17 integration + 8 unit tests, 10 of 10 mutations caught. Web: step-up dialog, sign-in second step, My account panel, OWNER policy toggle; 14 web tests (4 of 4 web mutations caught); 1 E2E. Initial JS 556.3 of 560 KiB. E2E fix: every axe scan now waits for running CSS transitions to finish (`settleAnimations`); `cod.e2e` had failed 3 of 6 runs on a button scanned mid-transition ("Check rows" → "Check again", 3.7–3.8:1 only while animating), 6 of 6 after
- [ ] M8 demo, documentation, release passport
  - [x] Test-stability fixes (routeFocus race, two cold-start timeouts) on `fix/route-focus-test-race` `66829af` — not pushed, awaiting approval
  - [ ] Final completeness audit ([FINAL_COMPLETENESS_AUDIT](FINAL_COMPLETENESS_AUDIT.md)) and its task list
  - [ ] Demo mode (FR-053, SEC-028, T-072), fictional seed, reset
  - [ ] Docs package, screenshots, case study, release passport, final acceptance report

## 4. Blockers

- None at the moment. Docker Desktop was started by Claude again on 2026-11-21 for the coverage run (container `orderbridge-db-1` healthy).

## 5. Next exact action

State 2026-11-21: M7 closed (main `4fe134a`, CI green). Working on `feature/m8-completion` (local). Next: finish `docs/FINAL_COMPLETENESS_AUDIT.md` (Phase 1), then build demo mode (P0), then the M8 documentation package. Waiting for the owner: push of `fix/route-focus-test-race`; D-4b Trivy/base-image downloads. Never run integration and E2E at the same time.
