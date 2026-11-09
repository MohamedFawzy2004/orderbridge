# M2 release readiness: PR #2 merge and M3 start

| | |
|---|---|
| Date | 2026-11-09, Africa/Cairo |
| Author | Claude Code (implementer). **Self-assessment**, not an independent audit. No score or rating is given |
| Authorizations | "ORDERBRIDGE — M2 FINAL HARDENING & PR #2 REVIEW" and "ORDERBRIDGE — M2 FINAL SECURITY & MERGE READINESS" (owner) |
| Companions | [M2_REPORT.md](M2_REPORT.md) §10–§11, [M2_FINAL_REVIEW.md](M2_FINAL_REVIEW.md) §7 |

The project is **not production-ready**. This document covers only the merge of PR #2 and the start of M3.

## 1. Branch and commits

- Branch `feature/m2-orders-ingestion` → `main`, [PR #2](https://github.com/MohamedFawzy2004/orderbridge/pull/2). **Merged by the owner's decision on 2026-11-09 at 08:42:51 UTC** as merge commit `2b04f419020d456c7fa93feec008b72777d0a74e` (parents `dafd4fc` and `da43bf5`). The merge was pinned to the reviewed head `da43bf5`. Its tree is identical to that head. The feature branch is kept (§13).

| Commit | What | CI |
|---|---|---|
| `4a67056` | M2 as first reviewed | Run [42575794206](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42575794206): success |
| `9d1b414`, `246a33e`, `809a34b`, `55dffcb` | Hardening: per-IP limit test, focus fixes, mapping profiles, timeline pages, docs | Run [42582189486](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42582189486) on `55dffcb`: success (both jobs) |
| `b3df592` | SR-1 fix (code and tests) | §9 |
| `da43bf5` | SR-1 docs and this document | §9 |

Code evaluated here: `b3df592d1fa995d9212e73d61f2522976e42aaa2`.

## 2. Decisions and approvals (owner, 2026-11-09)

| Decision | Status |
|---|---|
| DR-028 raw `text/csv` upload | APPROVED |
| DR-029 totals rule | APPROVED |
| DR-030 draft-only edits | APPROVED |
| DR-031 one CSV row = one order with one item | APPROVED for M2 (grouped rows = V1.1 change request) |
| DR-032 phone-suffix search scope | APPROVED |
| DR-033 per-workspace order numbers | APPROVED |
| DR-034 mapping profiles deferred | Deferral REJECTED, so profiles were **built in M2** |
| DR-035(a) reject every copy of a repeated order ID | APPROVED |
| DR-035(b) unpaginated timeline | Deferral REJECTED, so the cursor was **built in M2** |
| DR-036 contact details in import review (SR-1) | APPROVED, with the recommended option for all three parts; **built** |

No M2 decision is still open.

## 3. Functional gaps

- **Deferred by the approved plan:**
  - shipment-dependent order transitions (O9–O11, O13);
  - the `hasOpenException` and carrier filters;
  - timeline entries for shipments, exceptions, returns and COD;
  - scoped reveal for SUPPORT_AGENT.

  None of these is claimed as built.
- **CSV import of multi-item orders** is not supported (DR-031); use manual entry.
- **Acceptance criteria:** no known M2 criterion fails. The PARTIAL and NOT TESTED rows in M2_REPORT are verification gaps (§6), not known defects.

## 4. Security review and SR-1

### SR-1 analysis

The rows endpoint returned every uploaded cell, up to 5,000 rows. That included full phone numbers, street lines and unmapped columns, even though the wizard never shows them. The error-report CSV returned the same cells for refused rows, with no audit and no rate limit.

Only OWNER and OPERATIONS_MANAGER (`order.import`) could call these endpoints. Calls were workspace-scoped, and the logs never held values. Both roles may also reveal contact details, so this was not privilege escalation. It was, however, a bulk route around the audited, rate-limited reveal:

- it broke the "masked by default" rule (FR-016, SEC-009);
- it broke data minimisation (SEC-029);
- it skipped the audit trail (SEC-021);
- any future role given `order.import` without reveal permission would also have seen the raw values.

### Resolution (DR-036, commit `b3df592`)

- **Review list:** only mapped columns; the phone is masked and the street line hidden.
- **Error report:** keeps the original cells, but:
  - it now also needs `customer.pii.reveal`;
  - it counts against the same per-user limit as contact reveals;
  - each download is audited as `import.error_report.downloaded` (security category, no values).
- **Caching:** every import response is `no-store`.
- **Sample rows:** the 3 batch sample rows stay, because column mapping needs them.

Evidence: `import-pii.int.test.ts` (6 tests) and 5 mutation checks. Removing any one control makes a test fail.

| ID | Finding | Status |
|---|---|---|
| SR-1 / R-028 | Contact details in import review | **Fixed and tested** (mitigated) |
| R-026 | Import files and raw rows kept with no purge job | Open; required before any real-data pilot |
| H-1…H-7 | Focus after navigation, dialog focus return, leave guard, count announcements, microsecond timeline cursor, committed-batch transitions, per-IP limit test | Fixed with tests ([M2_FINAL_REVIEW.md](M2_FINAL_REVIEW.md) §7.2) |

Reviewed with no open finding:

- cross-tenant access (automated route and role matrix, 35 paths / 40 operations);
- PII masking in list, detail, timeline and import review, for all 5 roles;
- reveal audit and rate limit;
- CSV limits and formula neutralization;
- idempotency and concurrency;
- integer money;
- version conflicts;
- import batch transitions;
- database constraints and triggers;
- outbox written in the same transaction;
- signed cursors.

**No P0 or P1 finding is open.**

## 5. Test evidence

Local runs on the code at `b3df592`. Machine: i7-13650HX, 15.7 GB RAM, Windows 11, Node 24.19.0, PostgreSQL 18.6, Chromium 156 via Playwright 1.64.1.

| Suite | Passed | Failed | Skipped |
|---|---|---|---|
| Unit (scripts 5, contracts 5, API 91, web 60) | 161 | 0 | 0 |
| Integration, real PostgreSQL (10 files, 76.0 s) | 110 | 0 | 0 |
| Playwright E2E incl. axe (1.9 min) | 23 | 0 | 2 (opt-in screenshot captures) |

Also passed:

- format, lint and typecheck;
- OpenAPI check (35 paths / 40 operations);
- secret scan (217 files, no findings);
- dependency review (51 direct dependencies, none added in M2 hardening);
- `npm audit`: 0 high, 10 moderate in the dev-only ESLint tools (R-012);
- build and bundle budget: 506.5 KiB raw / 158.7 KiB gzip, budget 560 KiB.

Areas with focused tests:

- money precision (unit and integration, exact minor units);
- duplicate imports (concurrent and overlapping commits);
- idempotency (replays and in-flight leases);
- mapping-profile isolation, append-only storage and gap-free versions;
- timeline pagination (120 entries within 1 ms, cursor rejections);
- PII masking and the download policy (`import-pii.int.test.ts`);
- permission matrix and IDOR (`access.int.test.ts` plus per-module tests);
- keyboard and import UI (`keyboard-m2.e2e.ts`, web tests).

The SR-1 fix did not change the UI, because the wizard never displayed `values`. The E2E import journey still passes.

## 6. Browser and accessibility limits

- **Automated:**
  - axe;
  - keyboard-only order creation and CSV import;
  - leave guard;
  - timeline paging;
  - layouts from 320 to 1920 px;
  - RTL quick check at 390 and 1440 px;
  - 200% root font size at 1280 px.
- **Not done:**
  - manual screen-reader test;
  - native-Arabic RTL review;
  - real browser zoom;
  - slow or offline network;
  - browsers other than Chromium.
- **UI review:** manual. Impeccable's detector was not run (A-1).

## 7. Migrations

- `20261109090000_m2_mapping_profiles` was applied to the isolated copy `orderbridge_m2_mp_upgrade_check`, which holds fictional data. It ran in about 20 ms in one transaction. Row counts were unchanged and existing batches have no profile linked.
- Every integration run applies all 3 migrations to an empty database.
- Both migrations only add tables and columns; rollback is forward-fix.
- The SR-1 fix has no migration.
- `orderbridge_dev` was never touched.

## 8. Performance

These are single local runs, so treat them as indicative, not as benchmarks.

| Measurement | Value | Target |
|---|---|---|
| Preview of a 5,000-row file | 3,539 ms | ≤ 30 s (NFR-003) |
| Commit 3,000-row / 2,000-row import | 3,925 / 3,526 ms | — |
| Order list page, 5,000 orders: p95 / max over 30 pages | 172 / 227 ms | < 1,000 ms (assertion) |

## 9. CI status on the final SHA

| SHA | Run | Result |
|---|---|---|
| `55dffcb` | [42582189486](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42582189486) | success: "Lint, types, unit, security, build" and "Integration (real PostgreSQL) and E2E" |
| `da43bf5` (final PR head, includes `b3df592`) | [42584699866](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42584699866) | success: both jobs |
| `2b04f41` (merge commit on `main`) | [42587954872](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42587954872) | success: both jobs (08:42:57 → 08:47:20 UTC) |

Each result covers only its own commit. The run on `2b04f41` is the evidence for `main`.

## 10. Outstanding debt

The deadlines are proposals for the owner to confirm.

| Item | Severity | What | Proposed deadline |
|---|---|---|---|
| R-026 | Medium | Purge of import files and raw rows (90-day retention) | Before any real-data pilot |
| E-1 | Medium | DB statement and idle-in-transaction timeouts | By the end of M3 (workers arrive) |
| E-2 | Medium | In-memory sign-in throttle | Before any shared staging |
| E-4 | Low | Email failure after registration | Before any shared staging |
| E-3 | Low | CSP `'unsafe-inline'` styles | M7 hardening |
| E-7 | Low | Image size | M7 hardening |
| A-1 | Low | Unverified Impeccable launcher | Before any detector use |
| R-012 | Low | 10 moderate advisories in dev-only tools | When ESLint ships a fix |
| F-7 | Low | MaxListeners warning in tests | M3 |
| — | — | Scratch DBs `orderbridge_m2_upgrade_check`, `orderbridge_m2_mp_upgrade_check` | Drop when the owner says so |

## 11. Merge PR #2: GO / NO-GO

**GO once CI passes on the final pushed SHA.** All M2 decisions are made, SR-1 is fixed, no P0 or P1 finding is open, and every local gate passed.

**NO-GO** while that CI run is pending or failing. Merging is the owner's action; it will not be done automatically.

## 12. Start M3: GO / NO-GO

**NO-GO until the owner gives a separate authorization.** After PR #2 is merged, nothing found blocks M3 technically. M3 should plan E-1 (DB timeouts) together with its workers.

## 13. Merge record (2026-11-09)

| Item | Value |
|---|---|
| PR #2 | MERGED, 08:42:51 UTC, normal merge commit, owner approved |
| Merge commit | `2b04f419020d456c7fa93feec008b72777d0a74e` |
| Pinned head | `da43bf5987684b95286d946340bd45b815450962` (unchanged since the final review) |
| Accidental changes | None: the merge tree equals the reviewed head's tree |
| Migrations on `main` | `20261107231541_m1_identity_tenancy`, `20261108120000_m2_orders_ingestion`, `20261109090000_m2_mapping_profiles` |
| `main` CI | Run 42587954872: success, both jobs |
| Branches | `feature/m2-orders-ingestion` and `m1-release` kept |
| Deploy | None |

**M2 verdict: complete and merged.** It is **not** production-ready. The debt in §10 is unchanged.

The owner authorized M3 separately after this merge ("ORDERBRIDGE — M3 MASTER EXECUTION PROMPT"). M3 is tracked in its own milestone documents.
