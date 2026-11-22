# OrderBridge — final completeness audit (Phase 1)

| | |
|---|---|
| Date | 2026-11-21 (audit), 2026-11-22 (closing state after M8), Africa/Cairo |
| Code audited | `main` `4fe134a` (main CI run 44914755258 green, both jobs) plus `66829af` (test-stability fixes, `fix/route-focus-test-race`, [PR #11](https://github.com/MohamedFawzy2004/orderbridge/pull/11), CI green). Closing state: the M8 candidate on `feature/m8-completion` ([PR #12](https://github.com/MohamedFawzy2004/orderbridge/pull/12), CI green on `129f131`; closing commits local), gates in the [M8 report §3 and §8](milestones/M8_REPORT.md#84-closing-gates) |
| Scope | Approved MVP M1–M8 only (CLAUDE.md §3). No V1.1/M9 items. ClientFlow untouched |
| Data | Fictional only |
| Method | Every ID defined in docs 02, 03, 04, 06, 09 and 10 was checked against code, tests and runtime evidence. The matrix rows are produced by a script over the traceability CSV, the test files (410 files scanned for each ID and each linked T-ID) and the docs; every row that is not plainly complete was checked by hand (code read, test names read) and carries the reason. Statuses: COMPLETE, PARTIAL, MISSING, BROKEN, BLOCKED_EXTERNAL, NOT_APPLICABLE |
| Author | Claude (AI agent). This is **not** an independent human audit |

## 1. Result in one paragraph

**Closing state (2026-11-22, after M8).** Nothing in scope is MISSING or BROKEN. Demo mode, the one P0 gap, is built and tested (A-01). The other M8 tasks are done (A-07, A-08, A-09, A-11, A-14, A-15). M8's browser runs found and fixed further defects, each with a test: R-069 Report a problem, F-M8-2 email content, F-M8-3 status-import layout shift, and the screenshot findings. What remains PARTIAL or BLOCKED_EXTERNAL is evidence only a person or a host can give: a manual screen-reader pass, scheduled backups on a host, CI on Firefox and WebKit, an email provider, counsel review, the container scan and host-level controls. The owner's decisions on these are in §4 and in the [final acceptance report](FINAL_ACCEPTANCE_REPORT.md) §6. The counts in §2 are the closing state.

**Audit state (2026-11-21, before M8):** The approved MVP is built and tested except for one P0 feature: **demo mode (FR-053 / SEC-028 / US-047 / SCR-22 / T-072) is MISSING** — only a `Workspace.isDemo` column and a build-time banner flag exist; there is no server demo mode, isolation guard, outbound block, fictional operational seed, reset or test. Everything else in scope is COMPLETE, PARTIAL for evidence that only a human or a host can give (manual screen-reader pass, scheduled backups, counsel review, image scan), or BLOCKED_EXTERNAL on an open owner decision (hosting/email provider DR-018, image-scan downloads D-4b). No row is BROKEN. The traceability CSV was **out of date**: 24 rows did not match the evidence (most still said PARTIAL or PLANNED from M1/M2 although the work landed in M3–M7 with tests); this audit corrected them, each with its reason (task A-02). Branch coverage (NFR-020) had never been measured; it now is, and two modules below target were brought above it with behaviour tests (task A-03).

## 2. Counts

| Section | Rows | COMPLETE | PARTIAL | MISSING | BROKEN | BLOCKED_EXTERNAL | NOT_APPLICABLE |
|---|---|---|---|---|---|---|---|
| FR (doc 02) | 54 | 54 | 0 | 0 | 0 | 0 | 0 |
| NFR (doc 02) | 20 | 16 | 3 | 0 | 0 | 1 | 0 |
| SEC (doc 09) | 40 | 35 | 1 | 0 | 0 | 4 | 0 |
| US (doc 03) | 48 | 48 | 0 | 0 | 0 | 0 | 0 |
| SCR (doc 04; SCR-11/12 is one row) | 21 | 20 | 0 | 0 | 0 | 0 | 1 |
| DB invariants (doc 06) | 13 | 13 | 0 | 0 | 0 | 0 | 0 |
| T (doc 10) | 78 | 78 | 0 | 0 | 0 | 0 | 0 |
| **Total** | **274** | **264** | **4** | **0** | **0** | **5** | **1** |

Closing state, 2026-11-22. At the audit on 2026-11-21 the counts were: COMPLETE 253, PARTIAL 11, MISSING 4, BROKEN 0, BLOCKED_EXTERNAL 5, NOT_APPLICABLE 1.

The four MISSING rows of the audit were one feature, demo mode (FR-053, SEC-028, US-047, T-072), now COMPLETE.

"Runtime verified" means the behaviour was executed against the running system: integration tests drive the real HTTP API on a real PostgreSQL 18 database, E2E tests drive the built app in a browser. Latest runs: the M8 candidate gates ([M8 report §3](milestones/M8_REPORT.md#3-quality-gate-executions-on-the-final-candidate)); before that, main CI 44914755258 on `4fe134a` (integration and E2E on Chromium, green); local M7 runs on Chromium 37 passed, Firefox 37 passed, WebKit 31 passed with 14 skipped (8 opt-in and 6 keyboard-only journeys that WebKit's Tab model cannot run) ([M7_REPORT §3.1b](milestones/M7_REPORT.md)). Screens were captured from running builds in M1–M7 (`docs/milestones/m*-screenshots`).

## 3. Gap list and task list (prioritized)

| # | Priority | Gap | IDs | Task | Owner | Status |
|---|---|---|---|---|---|---|
| A-01 | **P0** | No demo mode | FR-053, SEC-028, US-047, SCR-22, T-072 | Server `DEMO_MODE`; refuse to start when any non-demo workspace exists; workspaces created in demo are demo; outbound storefront calls and email blocked (log sink); listed account/team/destructive actions refused with `DEMO_RESTRICTED`; banner driven by the server; fictional operational seed through the real API; `demo:reset` on an isolated `orderbridge_demo` database; API + E2E tests | Claude | DONE (M8: `demo.int.test.ts` 8 tests, `DemoBanner.test.tsx`, `demo-target.test.mjs`, E2E `e2e/demo/demo.demo.ts`; see [M8_REPORT](milestones/M8_REPORT.md)) |
| A-02 | P1 | Traceability CSV stale (20 rows) | FR-009, FR-013…016, FR-051, NFR-006, NFR-010, NFR-014, NFR-017, NFR-018, SEC-010, SEC-023, SEC-029, SEC-032, SEC-039 | Update status and evidence columns from this audit | Claude | **DONE** — 24 rows corrected with the reason appended ("final audit 2026-11-21") |
| A-03 | P1 | Coverage target unmeasured | NFR-020, T-020 | Measure branch coverage on the named modules; close gaps with behaviour tests, not by deleting guards | Claude | **DONE** — before: `sla.ts` 74.4 %, `matching.ts` 79.3 %; added `sla-edges.test.ts` (4), calendar API test (validation, versions, saved days drive SLA), four COD re-run tests (decided lines kept, submitted refused, dated statement picks fee terms, cross-workspace lock 404); each checked by a mutation that the tests caught. After: every named module ≥ 90 % (NFR-020 row) |
| A-04 | P1 | Test-stability fixes and M8 not on `main` | R-066 follow-up, M8 | Push `fix/route-focus-test-race` and `feature/m8-completion`, PRs, CI, merge | **Owner approval** | WAITING |
| A-05 | P1 | Manual screen-reader sample | NFR-005, HB-3 | A person with NVDA/VoiceOver walks the core journeys; an AI cannot give this evidence | **Owner / human tester** | BLOCKED_EXTERNAL |
| A-06 | P1 | Counsel review before real data | SEC-037, HB-8, DR-014 | Legal review of privacy note, retention, breach timelines | **Owner** | BLOCKED_EXTERNAL (not needed for the fictional demo) |
| A-07 | P2 | No SBOM at release | SEC-025, T-077 | `npm sbom --sbom-format cyclonedx` (built into npm 11, no new dependency) in the release passport | Claude | **DONE** (2026-11-21): `npm run release:sbom` → `docs/release/sbom-production.cdx.json`, CycloneDX 1.5, 123 production components (MIT 109, Apache-2.0 4, ISC 4, OFL-1.1 3; the 3 without a licence field are our own private workspace packages `api`, `web`, `contracts`) |
| A-08 | P2 | Browser end-to-end p95 at fixture volume not measured | NFR-002, T-073 | Playwright timing of the Action Center first page on the scale fixture, with machine spec | Claude | **DONE** (`8069188`): `e2e/demo/perf.demo.ts`, in-page timing, 5,000 orders and 600 open issues: Action Center p95 993 ms (baseline met narrowly, aspirational 600 ms not), orders p95 483 ms, throttled p95 2,950 ms. Closure (`1b70e31`): p95 1,228 → 661 ms measured back to back with a control ([M8 report §8.3](milestones/M8_REPORT.md#83-action-center-timing-a-08-nfr-002), [perf.json](milestones/m8-perf/perf.json)); 600 ms still not met |
| A-09 | P2 | Email content rules untested | SEC-038 | Test that every message links only to `PUBLIC_APP_URL` and carries no customer data, token in body only once; provider choice stays open (DR-018) | Claude | DONE (2026-11-21): found F-M8-2 (invitation email quoted the workspace and inviter names, which can hold URLs; names allowed line breaks). Fixed: no member-typed text in any email; names refuse control characters and bidi overrides; `m8-mail-hygiene.int.test.ts` 2/2 |
| A-10 | P2 | CI runs E2E on Chromium only | NFR-012 | Add Firefox and WebKit to CI (more Actions minutes and browser downloads on the runner) | **Owner decision** | PROPOSED |
| A-11 | P2 | RTL reviewed only by automated smoke | NFR-007, T-058 | Visual RTL pass on the running demo with screenshots; Arabic copy itself is V1.1 by decision | Claude | **DONE** (M8): five main surfaces (Overview, Action Center, Orders, Order journey, COD statement) captured in RTL at 1440 and 390 px, plus SS-11, from the running demo; axe and overflow clean. The layout mirrors; Arabic copy itself stays V1.1 (ADR-0008) |
| A-12 | P2 | Container image not run or scanned | SEC-026 | Needs the D-4b downloads (Trivy, base image) | **Owner decision** (answered "not yet") | BLOCKED_EXTERNAL |
| A-13 | P2 | Backups not scheduled | NFR-009, HB-5 | Needs a host (DR-018); the local commands and drill work | **Owner** (hosting) | BLOCKED_EXTERNAL |
| A-14 | P3 | Untagged tests | T-020, T-057, T-058, T-059, T-061, T-077 | Add the T-IDs to the existing test names so traceability scans find them | Claude | **DONE** (`8744a4e`) |
| A-15 | P3 | Doc drift | 06 §4.4 line 220 says DB-08 for return history "NOT TESTED yet"; it is (`returns.int.test.ts` "the database refuses what the API refuses (M4 tables, DB-08, SEC-021)") | Correct the sentence | Claude | **DONE** |
| A-16 | P3 | Per-process rate budgets | SEC-004 | Per-IP/per-user budgets are per process (auth/reveal/export are shared in PostgreSQL); fine for one instance; document for a multi-instance host | Claude | **DONE** — already documented in [11 §2](11_DEPLOYMENT.md#2-configuration-and-secrets) ("Several API instances"); no change needed |
| A-17 | P3 | Host-level controls | NFR-004, SEC-030, SEC-040 | Availability target, named infrastructure accounts, NTP: all need a host (DR-018) | **Owner** (hosting) | BLOCKED_EXTERNAL |

No P0 or P1 item is silently deferred: A-01…A-03 were Claude's and are done (A-01 in M8, [M8_PLAN](milestones/M8_PLAN.md)); A-04…A-06 need the owner or a human and are listed in the final acceptance report.

## 4. Decisions that are the owner's (grouped)

1. **Push `fix/route-focus-test-race`** and open its PR (A-04). Later, merging it.
2. **D-4b**: download Trivy and the base image to run and scan the container (A-12). Answered "not yet" on 2026-11-18; still needed for SEC-026.
3. **CI browsers**: add Firefox and WebKit to the CI E2E job (A-10).
4. **Demo restrictions** (A-01): the default applied is in [DR-058](18_DECISION_REGISTER.md) (proposed); the owner may change the list.
5. Open, not needed for the local fictional demo: hosting and email provider (DR-018), counsel review (DR-014).

## 5. Matrix

Columns: ID | Requirement | Implementation | Test Evidence | Runtime Verified | Gap | Priority | Status. Test evidence lists up to three files that reference the ID or its linked T-IDs (`+n` = more files), with the linked T-IDs in brackets.

### Functional requirements (FR) (54: COMPLETE 54)

| ID | Requirement | Implementation | Test Evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| FR-001 | Email+password sign-in with server-side session (P0) | identity | `auth.int.test.ts`, `auth.e2e.ts` [T-036] | E2E (auth) | — | — | COMPLETE |
| FR-002 | Sign-out and session revocation (P0) | identity | `members.int.test.ts`, `auth.e2e.ts` [T-035] | E2E (auth) | — | — | COMPLETE |
| FR-003 | Password reset single-use token (P0) | identity | `auth.int.test.ts`, `members.int.test.ts` [T-037] | Integration (real PostgreSQL); E2E area: auth, mfa | — | — | COMPLETE |
| FR-004 | Create workspace as OWNER (P0) | workspaces | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +1 [T-033] | E2E (cod) | — | — | COMPLETE |
| FR-005 | Invite member with role and expiry (P0) | workspaces | `auth.int.test.ts`, `members.int.test.ts` [T-037] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| FR-006 | Change role or remove member; last-owner guard (P0) | workspaces | `access.int.test.ts`, `revocation.int.test.ts`, `members.int.test.ts` +1 [T-035] | E2E (auth) | — | — | COMPLETE |
| FR-007 | Authorize user-membership-workspace-resource-action on every request (P0) | workspaces | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +2 [T-033, T-034] | E2E (cod) | — | — | COMPLETE |
| FR-008 | Append-only audit log and viewer (P0) | audit | `security.int.test.ts` [T-041] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| FR-009 | Workspace settings timezone business hours SLA (P0) | workspaces + `exceptions/calendar.ts`, Settings › Business hours | `m7-kpis.int.test.ts`, `m3-domain.test.ts`, `m7-reporting.test.ts` +1 [T-071] | Integration (real PostgreSQL); E2E area: auth | CSV said PARTIAL (business hours/SLA were deferred to M3); built in M3 with IANA zone, hours, holidays, SLA hours, audit; edits apply to new due times only (DR-020) | — | COMPLETE |
| FR-010 | TOTP MFA for OWNER and FINANCE (P1) | identity | `access.int.test.ts`, `m7-mfa.int.test.ts`, `mfa.test.tsx` +1 [T-044] | E2E (mfa) | — | — | COMPLETE |
| FR-011 | Manual order create and confirm (P0) | orders | `orders.int.test.ts`, `imports.int.test.ts`, `security.int.test.ts` [T-039] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | — | — | COMPLETE |
| FR-012 | Order CSV import with preview and commit (P0) | orders | `imports.int.test.ts`, `csv-import.test.ts`, `shipments.int.test.ts` [T-061, T-062, T-064] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | — | — | COMPLETE |
| FR-013 | Order list filters search cursor pagination (P0) | `orders/service.ts` list (keyset cursor, signed, filter-bound) | `orders.int.test.ts`, `shipments.int.test.ts`, `scale-m3.int.test.ts` [T-073] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | CSV said PARTIAL (open-exception and carrier filters waited for M3, F-35); both filters live since M3 | — | COMPLETE |
| FR-014 | Order detail with unified timeline (P0) | `orders/service.ts` timeline | `orders.int.test.ts`, `shipments.int.test.ts`, `access.int.test.ts` +1 [T-034, T-038] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | CSV stale: timeline carries history, shipment events, exception actions, returns, COD, notes; ordered by time then sequence (tested at same millisecond) | — | COMPLETE |
| FR-015 | Order commercial state machine (P0) | `orders/state-machine.ts` | `orders.int.test.ts`, `shipments.int.test.ts` [T-067] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | CSV stale: ILLEGAL_TRANSITION, VERSION_CONFLICT, history + audit + outbox in one transaction are tested | — | COMPLETE |
| FR-016 | Customer PII masking and audited reveal (P0) | `customers/` mask, reveal, `phone.ts` | `exceptions.int.test.ts`, `import-pii.int.test.ts`, `orders.int.test.ts` +1 [T-038] | Integration (real PostgreSQL); E2E area: orders | CSV stale. Reveal roles narrowed by approved decisions: OWNER, OPERATIONS_MANAGER; SUPPORT_AGENT only on an active exception assigned to them (DR-040); phone search limited (DR-032) | — | COMPLETE |
| FR-017 | Append-only internal notes (P0) | orders | `orders.int.test.ts`, `security.int.test.ts` [T-043] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | — | — | COMPLETE |
| FR-018 | Create or link shipment with scoped tracking uniqueness (P0) | shipments | `shipments.int.test.ts`, `cod.int.test.ts` [T-065, T-007] | Integration (real PostgreSQL); E2E area: screenshots-m3 | — | — | COMPLETE |
| FR-019 | Carrier status CSV import (P0) | shipments | `shipments.int.test.ts`, `m6-processor.int.test.ts`, `m3-domain.test.ts` +2 [T-023, T-025] | E2E (action-center) | — | — | COMPLETE |
| FR-020 | Versioned provider status mapping (P0) | shipments | `shipments.int.test.ts`, `statusMapping.test.tsx` [T-066] | Integration (real PostgreSQL); E2E area: screenshots-m3 | — | — | COMPLETE |
| FR-021 | Duplicate and out-of-order shipment event handling (P0) | shipments | `m3-harness.ts`, `shipments.int.test.ts`, `m3-domain.test.ts` +2 [T-023, T-068] | E2E (action-center) | — | — | COMPLETE |
| FR-022 | Rule-based exception detection with incident keys (P0) | exception-center | `exceptions.int.test.ts`, `shipments.int.test.ts`, `m3-domain.test.ts` [T-069] | Integration (real PostgreSQL); E2E area: action-center | — | — | COMPLETE |
| FR-023 | Manual exception creation (P0) | exception-center | `exceptions.int.test.ts` [T-069] | Integration (real PostgreSQL); E2E area: action-center | — | — | COMPLETE |
| FR-024 | Action Center prioritized queue (P0) | exception-center | `exceptions.int.test.ts`, `action-center.e2e.ts`, `scale-m3.int.test.ts` [T-054, T-073] | E2E (action-center) | — | — | COMPLETE |
| FR-025 | Assign reassign self-claim (P0) | exception-center | `exceptions.int.test.ts` [T-070] | Integration (real PostgreSQL); E2E area: action-center | — | — | COMPLETE |
| FR-026 | Exception lifecycle resolve reopen (P0) | exception-center | `exceptions.int.test.ts`, `m3-domain.test.ts` [T-069] | Integration (real PostgreSQL); E2E area: action-center | — | — | COMPLETE |
| FR-027 | SLA computation in business hours (P0) | exception-center | `exceptions.int.test.ts`, `m3-domain.test.ts`, `sla-edges.test.ts` +3 [T-071] | Integration (real PostgreSQL); E2E area: action-center | — | — | COMPLETE |
| FR-028 | Bulk actions with per-item results (P1) | exception-center | `action-center.e2e.ts`, `exceptions.int.test.ts` [T-056, T-069] | E2E (action-center) | — | — | COMPLETE |
| FR-029 | Create return request (P0) | returns | `returns.int.test.ts`, `returns.e2e.ts` [T-045] | E2E (returns) | — | — | COMPLETE |
| FR-030 | Returnable quantity cap under concurrency (P0) | returns | `returns.int.test.ts`, `returns.e2e.ts` [T-045, T-046] | E2E (returns) | — | — | COMPLETE |
| FR-031 | Approve or reject return (P0) | returns | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +1 [T-033] | E2E (cod) | — | — | COMPLETE |
| FR-032 | Return transit tracking (P0) | returns | `returns.int.test.ts` [T-050] | Integration (real PostgreSQL); E2E area: returns | — | — | COMPLETE |
| FR-033 | Receive and inspect per item (P0) | returns | `returns.int.test.ts` [T-047] | Integration (real PostgreSQL); E2E area: returns | — | — | COMPLETE |
| FR-034 | Record resolution (decision only) (P0) | returns | `returns.int.test.ts`, `returns.e2e.ts` [T-048, T-051, T-052, T-010 (COD proposal tested in M5)] | E2E (returns) | — | — | COMPLETE |
| FR-035 | Cancel or reopen return (P0) | returns | `returns.int.test.ts` [T-049, T-050] | Integration (real PostgreSQL); E2E area: returns | — | — | COMPLETE |
| FR-036 | Workspace return policy (P1) | returns | `returns.int.test.ts`, `m4-domain.test.ts`, `returns.test.tsx` +1 [T-045, T-051] | E2E (returns) | — | — | COMPLETE |
| FR-037 | COD statement import preview commit (P0) | cod | `cod.int.test.ts`, `cod-rules.test.ts` [T-006, T-012, T-019] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-038 | Fee agreement versions (P0) | cod | `cod.int.test.ts`, `cod-rules.test.ts` [T-004, T-014] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-039 | Matching run with strict criteria (P0) | cod | `cod.int.test.ts`, `cod-rules.test.ts`, `cod.e2e.ts` [T-001, T-002, T-003, T-007, T-008, T-011, T-015, T-016] | E2E (cod) | — | — | COMPLETE |
| FR-040 | Derived settlement status (P0) | cod | `cod.test.tsx`, `cod.int.test.ts`, `cod-rules.test.ts` [T-005, T-020] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-041 | Manual match unmatch reject (P0) | cod | `cod.int.test.ts`, `cod-rules.test.ts` [T-016, T-020] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-042 | Compensating adjustments (P0) | cod | `cod.int.test.ts`, `cod-rules.test.ts` [T-009, T-010] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-043 | Review approve finalize with separation of duties (P0) | cod | `cod.int.test.ts`, `cod.e2e.ts` [T-013, T-017, T-018] | E2E (cod) | — | — | COMPLETE |
| FR-044 | Reconciliation report and safe export (P0) | cod | `cod.int.test.ts`, `imports.int.test.ts`, `m7-exports.int.test.ts` +2 [T-063] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| FR-045 | Connect WooCommerce with SSRF guard and encrypted secrets (P0) | integrations | `integrations.int.test.ts`, `m6-integrations.test.ts`, `integrations.e2e.ts` [T-031, T-032] | E2E (integrations) | — | — | COMPLETE |
| FR-046 | Webhook receiver 9-step ingestion (P0) | integrations | `integrations.int.test.ts`, `m6-processor.int.test.ts`, `access.int.test.ts` +4 [T-021, T-022, T-023, T-024, T-025, T-026, T-027] | E2E (action-center) | — | — | COMPLETE |
| FR-047 | Backfill sync (P0) | integrations | `integrations.int.test.ts`, `m6-backfill.int.test.ts`, `m6-integrations.test.ts` [T-028, T-029] | Integration (real PostgreSQL); E2E area: integrations, woocommerce-local, journey-m7 | — | — | COMPLETE |
| FR-048 | Failed job console retry discard (P0) | jobs | `m6-jobs.int.test.ts` [T-030] | Integration (real PostgreSQL); E2E area: integrations | — | — | COMPLETE |
| FR-049 | Integration health page (P0) | integrations | `integrations.int.test.ts`, `m6-backfill.int.test.ts`, `m6-integrations.test.ts` [T-029, T-032] | Integration (real PostgreSQL); E2E area: integrations, woocommerce-local, journey-m7 | — | — | COMPLETE |
| FR-050 | Carrier adapter interface CSV plus simulated Bosta (P0) | shipments | `shipments.int.test.ts`, `carrier-adapters.test.ts` [T-066] | Integration (real PostgreSQL); E2E area: screenshots-m3 | — | — | COMPLETE |
| FR-051 | Overview KPI dashboard (P1) | `reporting/kpis.ts`, Overview tiles | `m7-kpis.int.test.ts`, `KpiPanel.test.tsx`, `scale-m3.int.test.ts` [T-073] | Integration (real PostgreSQL); E2E area: journey-m7, screenshots-m7 | PARTIAL "until T-073" is resolved: T-073 ran in M7 slice 8. Pilot targets need real data (not measurable) | — | COMPLETE |
| FR-052 | Formula-safe CSV exports (P1) | orders/exceptions/returns | `m7-exports.int.test.ts`, `scale-m3.int.test.ts`, `orders.test.tsx` +6 [T-063] | E2E (orders) | — | — | COMPLETE |
| FR-053 | Demo mode with guards and reset (P0) | `DEMO_MODE`, `modules/demo/demo.ts` (startup guard, DR-058 block list), log mail sink, closed integration network, `demo-seed.ts`, `demo:reset`/`demo:start` | `demo.int.test.ts`, `demo-target.test.mjs`, `DemoBanner.test.tsx`, `e2e/demo/demo.demo.ts` [T-072] | Integration (real PostgreSQL) + E2E on the built demo (M8) | Built in M8 (A-01). The blocked list is DR-058, still PROPOSED. Local only; no hosted demo (DR-018) | — | COMPLETE |
| FR-054 | Customer anonymization request (P1) | customers | `m7-retention.int.test.ts`, `orders.test.tsx` [T-042] | Integration (real PostgreSQL); E2E area: orders | — | — | COMPLETE |

### Non-functional requirements (NFR) (20: COMPLETE 16 · PARTIAL 3 · BLOCKED_EXTERNAL 1)

| ID | Requirement | Implementation | Test Evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| NFR-001 | List endpoints p95 <= 500 ms on fixture (P0) | all | `scale-m3.int.test.ts` [T-073] | Integration (real PostgreSQL) | — | — | COMPLETE |
| NFR-002 | Action Center first page p95 <= 1 s (P0) | Action Center query + indexes | `scale-m3.int.test.ts` [T-073] | Integration (real PostgreSQL); E2E area: action-center | Server p95 138 ms on perf-5k (M7). Browser end to end in the built app (M8, `perf.demo.ts`, 5,000 orders and 600 open issues): p95 661 ms after `1b70e31` (993 ms before), so the 1 s baseline is met; the 600 ms aspirational target is not | — | COMPLETE |
| NFR-003 | CSV preview 5k rows <= 30 s with caps (P0) | orders | `scale-m3.int.test.ts`, `scale.int.test.ts`, `imports.int.test.ts` +2 [T-064, T-073] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | — | — | COMPLETE |
| NFR-004 | Pilot availability target (unknown) (P1) | health/readiness endpoints | `backup-crypto.test.mjs`, `db-snapshot.test.mjs` [T-074] | Unit/CI script only | Target depends on hosting (DR-018 open); no SLA promised | P3 | BLOCKED_EXTERNAL |
| NFR-005 | WCAG 2.2 AA (P0) | apps/web (axe, contrast tokens, keyboard) | `a11y.e2e.ts`, `action-center.e2e.ts`, `actionCenter.test.tsx` +2 [T-053, T-054, T-055, T-056, T-059, T-060] | E2E (a11y, action-center, screenshots-m7) | Automated axe + keyboard E2E pass; a manual screen-reader sample needs a human with assistive technology (not done by an AI) | P1 | PARTIAL |
| NFR-006 | Responsive breakpoints and zoom (P0) | apps/web responsive layouts | `auth.e2e.ts`, `orders.e2e.ts` [T-057] | E2E (auth, orders) | CSV stale: E2E checks 320–1920 px incl. 200 %/400 % zoom widths (auth, orders); M7 screenshots at 360/390/768/1024/1440/1920. Real-device check NOT RUN | — | COMPLETE |
| NFR-007 | i18n keys and RTL readiness (P0) | `src/i18n/` keys, logical CSS | `keyboard-m2.e2e.ts`, `screenshots-m7.e2e.ts`, `ss-cases.demo.ts` (SS-11) [T-058] | E2E + reviewed captures (M8) | Readiness met: keys everywhere, logical CSS, mirrored layout checked by the automated smoke and by a visual review of SS-11 on the running demo (A-11). Arabic copy, and a review with Arabic text, are V1.1 by decision (ADR-0008) | — | COMPLETE |
| NFR-008 | Structured logs and health checks (P0) | ops | `log-redaction.test.ts`, `m7-log-redaction.int.test.ts`, `security.int.test.ts` [T-040] | Integration (real PostgreSQL) | — | — | COMPLETE |
| NFR-009 | RPO 24 h RTO 4 h with restore drill (P0) | `scripts/backup.mjs`, `restore-drill.mjs` | `backup-crypto.test.mjs`, `db-snapshot.test.mjs` [T-074] | Unit/CI script only | Encrypted backup + isolated restore drill PASS (T-074); a scheduled backup needs a host (DR-018) | P2 | PARTIAL |
| NFR-010 | Selected ASVS 5.0 controls (P0) | SEC-### controls mapped to ASVS chapters in doc 09 | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +2 [T-033, T-034] | E2E (cod) | CSV said PLANNED; mapping exists and SEC rows are tested; no certification claimed | — | COMPLETE |
| NFR-011 | Retention defaults (P1) | ops | `m7-retention.int.test.ts` [T-042] | Integration (real PostgreSQL) | — | — | COMPLETE |
| NFR-012 | Browser compatibility matrix (P1) | Playwright projects chromium/firefox/webkit | `auth.e2e.ts`, `orders.e2e.ts` [T-057] | E2E (auth, orders) | Local M7 run on 3 engines (WebKit: 6 keyboard journeys SKIPPED, platform limit); CI runs Chromium only | P2 | PARTIAL |
| NFR-013 | Idempotency keys on mutations (P0) | all | `imports.int.test.ts`, `orders.int.test.ts`, `security.int.test.ts` [T-039] | Integration (real PostgreSQL) | — | — | COMPLETE |
| NFR-014 | No lost updates (versions and locks) (P0) | `version` columns + row locks in every module | `cod.int.test.ts`, `cod.e2e.ts`, `returns.int.test.ts` +1 [T-013, T-046, T-070] | E2E (cod) | CSV said "members only" (M1); versions/locks now on orders, exceptions, returns, COD with concurrency tests | — | COMPLETE |
| NFR-015 | Append-only audit at DB privilege level (P0) | audit | `security.int.test.ts` [T-041] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| NFR-016 | Module boundaries enforced by lint (P1) | all | `lint-boundaries.test.ts` [T-078] | Unit/CI script only | — | — | COMPLETE |
| NFR-017 | PII minimization and masking (P0) | server-side masking, reveal, anonymization, retention | `orders.int.test.ts`, `m7-log-redaction.int.test.ts`, `security.int.test.ts` +1 [T-038, T-040] | Integration (real PostgreSQL); E2E area: orders | CSV stale: masking for every role, audited reveal, FR-054 anonymization, NFR-011 retention tested | — | COMPLETE |
| NFR-018 | UTC storage IANA presentation DST-safe (P0) | `timestamptz`, `formatDateTime`, SLA calendar | `m7-kpis.int.test.ts`, `m3-domain.test.ts`, `m7-reporting.test.ts` +1 [T-071] | Integration (real PostgreSQL) | CSV said DST test NOT RUN (M1); SLA calendar tests run on IANA zones (`m3-domain.test.ts`) | — | COMPLETE |
| NFR-019 | Integer minor-unit money no floats (P0) | cod | `orders.test.ts`, `orders.test.tsx`, `cod.int.test.ts` +1 [T-019, T-020] | Integration (real PostgreSQL); E2E area: cod | — | — | COMPLETE |
| NFR-020 | Coverage targets on state machines and money (P1) | state-machine, money, SLA, matching modules | `cod.int.test.ts`, `exceptions.int.test.ts`, `sla-edges.test.ts` +1 [T-020] | Integration (real PostgreSQL) | Measured 2026-11-21 (Vitest v8, unit + integration on PostgreSQL 18): branch coverage orders state machine 95.9 %, shipments 100 %, returns 92.2 %, exceptions lifecycle 92.0 %, `exceptions/sla.ts` 90.7 %, `cod/matching.ts` 91.4 %, contracts `money` 93.3 %, `cod-rules` 94.3 %. Before this audit `sla.ts` (74.4 %) and `matching.ts` (79.3 %) were below target; new tests closed it, each checked by a mutation. Outside the named list: `calendar.ts` 85.7 %, `settlement.ts` 88.2 % (remaining misses are defensive fallbacks). Coverage is not correctness | — | COMPLETE |

### Security requirements (SEC) (40: COMPLETE 35 · PARTIAL 1 · BLOCKED_EXTERNAL 4)

| ID | Requirement | Implementation | Test Evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| SEC-001 | Argon2id password policy (P0) | identity | `auth.int.test.ts`, `auth.e2e.ts` [T-036] | E2E (auth) | — | — | COMPLETE |
| SEC-002 | Session cookie and lifetime (P0) | identity | `auth.int.test.ts`, `m7-production-start.int.test.ts`, `identity.test.ts` +2 [T-035] | E2E (auth) | — | — | COMPLETE |
| SEC-003 | Login throttling and lockout (P0) | identity | `auth.int.test.ts`, `m7-throttle.int.test.ts`, `identity.test.ts` +1 [T-036] | E2E (auth) | — | — | COMPLETE |
| SEC-004 | Rate limits body caps timeouts (P0) | `http/` limits, timeouts; PostgreSQL counters | `m7-throttle.int.test.ts`, `security.int.test.ts`, `server-timeouts.test.ts` +1 [T-027] | Integration (real PostgreSQL) | Timeouts fixed (M1 D-02); auth/reveal/export counters shared in PostgreSQL; per-IP/per-user budgets are per process — correct for the one-instance deployment in scope and documented for several instances in doc 11 §2 (task A-16) | — | COMPLETE |
| SEC-005 | Session revocation on sensitive changes (P0) | identity | `m7-production-start.int.test.ts`, `revocation.int.test.ts`, `members.int.test.ts` +1 [T-035] | E2E (auth) | — | — | COMPLETE |
| SEC-006 | CSRF token plus Origin check (P0) | identity | `m7-production-start.int.test.ts`, `security.int.test.ts` [T-043] | Integration (real PostgreSQL); E2E area: auth, mfa | — | — | COMPLETE |
| SEC-007 | Object-level authorization by workspace (P0) | workspaces | `access.int.test.ts`, `m7-bola.int.test.ts`, `orders.int.test.ts` [T-034] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| SEC-008 | Function-level deny-by-default authorization (P0) | workspaces | `cod.int.test.ts`, `m7-bola.int.test.ts`, `access.int.test.ts` +2 [T-033] | E2E (cod) | — | — | COMPLETE |
| SEC-009 | Property-level authorization and masking (P0) | customers | `import-pii.int.test.ts`, `orders.int.test.ts` [T-038] | Integration (real PostgreSQL); E2E area: orders | — | — | COMPLETE |
| SEC-010 | Sensitive business flow controls (SoD MFA caps) (P0) | COD SoD checks (DB-06), step-up `pipeline.ts`, bulk cap | `cod.int.test.ts`, `m7-mfa.int.test.ts`, `mfa.e2e.ts` [T-017, T-044] | E2E (mfa) | CSV stale: importer ≠ approver at the database, MFA step-up on approvals when policy is on, bulk cap 100, reveal rate limit — all tested | — | COMPLETE |
| SEC-011 | Strict schemas against mass assignment (P0) | all | `security.int.test.ts` [T-043] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-012 | Output encoding no raw HTML (P0) | web | `security.int.test.ts` [T-043] | Integration (real PostgreSQL); E2E area: a11y, keyboard-m2 | — | — | COMPLETE |
| SEC-013 | Security headers and CSP (P0) | all | `m7-production-start.int.test.ts`, `security.int.test.ts` [T-043] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-014 | SSRF protections for store URL (P0) | integrations | `integrations.int.test.ts`, `m6-integrations.test.ts`, `integrations.e2e.ts` [T-031] | E2E (integrations) | — | — | COMPLETE |
| SEC-015 | Webhook HMAC and path-based tenant binding (P0) | integrations | `access.int.test.ts`, `integrations.int.test.ts` [T-022, T-026] | Integration (real PostgreSQL); E2E area: integrations, woocommerce-local, journey-m7 | — | — | COMPLETE |
| SEC-016 | Webhook secret rotation and replay neutralization (P0) | integrations | `integrations.int.test.ts`, `m6-processor.int.test.ts`, `shipments.int.test.ts` +2 [T-021, T-023, T-032] | E2E (action-center) | — | — | COMPLETE |
| SEC-017 | Safe consumption of provider APIs (P0) | integrations | `m6-integrations.test.ts`, `integrations.int.test.ts`, `m6-backfill.int.test.ts` +1 [T-027, T-029, T-031] | E2E (integrations) | — | — | COMPLETE |
| SEC-018 | Integration secrets encrypted at rest (P0) | integrations | `harness.ts`, `m6-integrations.test.ts`, `integrations.int.test.ts` [T-032] | Integration (real PostgreSQL); E2E area: integrations, woocommerce-local, journey-m7 | — | — | COMPLETE |
| SEC-019 | No secrets in Git and secret scanning (P0) | ops | `security.int.test.ts`, `identity.test.ts`, `scan-secrets.test.mjs` [T-075] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-020 | Log redaction allowlist (P0) | all | `m7-log-redaction.int.test.ts`, `security.int.test.ts`, `log-redaction.test.ts` [T-040] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-021 | Audit coverage and immutability (P0) | audit | `exceptions.int.test.ts`, `import-pii.int.test.ts`, `returns.int.test.ts` +1 [T-041] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| SEC-022 | CSV import safety limits (P0) | orders | `shipments.int.test.ts`, `imports.int.test.ts`, `csv-import.test.ts` [T-062, T-064] | Integration (real PostgreSQL); E2E area: orders, keyboard-m2 | — | — | COMPLETE |
| SEC-023 | CSV export formula neutralization (P0) | `infra/csv.ts` + four exports | `cod.int.test.ts`, `imports.int.test.ts`, `m7-exports.int.test.ts` +2 [T-063] | Integration (real PostgreSQL); E2E area: journey-m7, screenshots-m7 | CSV stale: orders, exceptions, returns, COD statement exports neutralize formulas; tested in `m7-exports` | — | COMPLETE |
| SEC-024 | Config validation and safe errors (P0) | all | `m7-production-start.int.test.ts`, `config.test.ts` [T-076] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-025 | Supply-chain controls (P0) | lockfile, `security:audit`, `security:deps-reviewed` in CI, `release:sbom` | `check-audit.test.mjs` [T-077] | Unit/CI script + SBOM (M8) | All gates run in CI; CycloneDX SBOM in `docs/release/` (A-07). M8 also declared `fast-check`, which tests used without declaring (R-068). Image scan is SEC-026 | — | COMPLETE |
| SEC-026 | Container hardening and image scan (P1) | Dockerfile non-root, healthcheck; compose read-only root, caps dropped | —  | NOT RUN | Container run + Trivy image scan need downloads the owner has not approved yet (D-4b "not yet") | P2 | BLOCKED_EXTERNAL |
| SEC-027 | API inventory and OpenAPI drift check (P0) | all | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +1 [T-033] | E2E (cod) | — | — | COMPLETE |
| SEC-028 | Demo isolation (P0) | startup guard (any non-demo workspace → refuse), `*_demo` name check, own database, no outbound mail or storefront calls | `demo.int.test.ts`, `demo-target.test.mjs`, `e2e/demo/demo.demo.ts` [T-072] | Integration (real PostgreSQL) + E2E (M8) | Built in M8 (A-01) | — | COMPLETE |
| SEC-029 | PII minimization reveal audit retention (P0) | masking, audited reveal, anonymization, retention jobs | `import-pii.int.test.ts`, `orders.int.test.ts`, `m7-retention.int.test.ts` [T-038, T-042] | Integration (real PostgreSQL); E2E area: orders | CSV stale; see NFR-017, FR-054, NFR-011 | — | COMPLETE |
| SEC-030 | No product super-admin; break-glass ops (P1) | no product super-admin; reviewed break-glass SQL | `m7-break-glass.int.test.ts`  | Integration (real PostgreSQL) | Named infrastructure accounts need a host (DR-018) | P3 | BLOCKED_EXTERNAL |
| SEC-031 | Encrypted backups and isolated restore (P0) | ops | `backup-crypto.test.mjs`, `db-snapshot.test.mjs` [T-074] | Unit/CI script only | — | — | COMPLETE |
| SEC-032 | TOTP MFA privileged roles (P1) | `identity/mfa.ts`, `totp.ts` | `access.int.test.ts`, `m7-break-glass.int.test.ts`, `m7-mfa.int.test.ts` +2 [T-044] | E2E (mfa) | In-app MFA reset not built **by approved decision** E-2 (DR-056): break-glass only in the MVP | — | COMPLETE |
| SEC-033 | Reset and invitation token hygiene (P0) | identity | `auth.int.test.ts`, `members.int.test.ts` [T-037] | Integration (real PostgreSQL); E2E area: auth, mfa | — | — | COMPLETE |
| SEC-034 | No cross-tenant enumeration (P0) | workspaces | `access.int.test.ts`, `m7-bola.int.test.ts`, `orders.int.test.ts` +3 [T-034, T-040] | Integration (real PostgreSQL); E2E area: auth | — | — | COMPLETE |
| SEC-035 | Scoped idempotency keys (P0) | all | `imports.int.test.ts`, `orders.int.test.ts`, `security.int.test.ts` [T-039] | Integration (real PostgreSQL) | — | — | COMPLETE |
| SEC-036 | Worker robustness quarantine fairness (P0) | jobs | `m6-jobs.int.test.ts` [T-030] | Integration (real PostgreSQL); E2E area: integrations | — | — | COMPLETE |
| SEC-037 | Privacy governance and incident process (P0) | incident runbook + privacy note (doc 11) | —  | NOT RUN | Counsel review (DR-014) must happen before real data; runbook not exercised | P1 | BLOCKED_EXTERNAL |
| SEC-038 | Transactional email hygiene (P1) | `infra/mailer.ts` (dev-file / memory / disabled); `workspaces/service.ts` invitation text; `DisplayNameSchema`/`WorkspaceNameSchema` | `m8-mail-hygiene.int.test.ts` | PASS 2/2 | Content rules tested for all four mail kinds (app-origin links only, token in the fragment, no member-typed text). Provider choice is open (DR-018), so production sending stays disabled | — | PARTIAL (provider) |
| SEC-039 | Developer and agent tooling controls (P1) | tool install audit in doc 09; Impeccable launcher not run | —  | NOT RUN | Process control, reviewed each milestone; no secrets or real PII given to tools | — | COMPLETE |
| SEC-040 | Clock synchronization (P1) | times stored UTC by the database | `m7-kpis.int.test.ts`, `m3-domain.test.ts`, `m7-reporting.test.ts` +1 [T-071] | Integration (real PostgreSQL) | NTP is a host setting (DR-018) | P3 | BLOCKED_EXTERNAL |

### User stories (US) (48: COMPLETE 48)

| ID | Story | Requirements | Test Evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| US-001 | Sign in | FR-001 | `auth.e2e.ts` | via FR rows | — | — | COMPLETE |
| US-002 | Sign out and manage sessions | FR-002 | — | via FR rows | — | — | COMPLETE |
| US-003 | Reset password | FR-003 | — | via FR rows | — | — | COMPLETE |
| US-004 | Create workspace | FR-004 | `auth.e2e.ts` | via FR rows | — | — | COMPLETE |
| US-005 | Invite a member | FR-005 | — | via FR rows | — | — | COMPLETE |
| US-006 | Change role or remove member | FR-006 | — | via FR rows | — | — | COMPLETE |
| US-007 | Access is limited to my role and workspace | FR-007 | — | via FR rows | — | — | COMPLETE |
| US-008 | Review audit log | FR-008 | — | via FR rows | — | — | COMPLETE |
| US-009 | Configure workspace operations | FR-009, FR-027 | — | via FR rows | — | — | COMPLETE |
| US-010 | Use MFA for privileged access | FR-010 | — | via FR rows | — | — | COMPLETE |
| US-011 | Create a manual order | FR-011 | `orders.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-012 | Import orders from CSV | FR-012 | `imports.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-013 | Find orders | FR-013 | `orders.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-014 | See the whole story of an order | FR-014 | — | via FR rows | — | — | COMPLETE |
| US-015 | Change order status | FR-015 | `orders.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-016 | Protect customer contact data | FR-016 | `orders.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-017 | Add internal notes | FR-017 | `orders.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-018 | Create or link a shipment | FR-018 | — | via FR rows | — | — | COMPLETE |
| US-019 | Import carrier status updates | FR-019, FR-021, FR-050 | — | via FR rows | — | — | COMPLETE |
| US-020 | Map carrier statuses | FR-020 | `statusMapping.test.tsx` | via FR rows | — | — | COMPLETE |
| US-021 | Automatic exceptions | FR-022 | — | via FR rows | — | — | COMPLETE |
| US-022 | Raise a manual exception | FR-023 | — | via FR rows | — | — | COMPLETE |
| US-023 | Work the Action Center | FR-024 | — | via FR rows | — | — | COMPLETE |
| US-024 | Assign and claim | FR-025 | `actionCenter.test.tsx` | via FR rows | — | — | COMPLETE |
| US-025 | Resolve and reopen | FR-026 | — | via FR rows | — | — | COMPLETE |
| US-026 | See SLA risk | FR-027 | — | via FR rows | — | — | COMPLETE |
| US-027 | Bulk assign | FR-028 | — | via FR rows | — | — | COMPLETE |
| US-028 | Create a return | FR-029, FR-030 | `returns.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-029 | Approve or reject | FR-031 | — | via FR rows | — | — | COMPLETE |
| US-030 | Receive and inspect | FR-032, FR-033 | — | via FR rows | — | — | COMPLETE |
| US-031 | Record the resolution | FR-034 | — | via FR rows | — | — | COMPLETE |
| US-032 | Cancel or reopen a return | FR-035 | — | via FR rows | — | — | COMPLETE |
| US-033 | Configure return policy | FR-036 | `returns.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-034 | Import a courier statement | FR-037 | — | via FR rows | — | — | COMPLETE |
| US-035 | Configure fee agreement | FR-038 | — | via FR rows | — | — | COMPLETE |
| US-036 | Review matching results | FR-039, FR-040 | — | via FR rows | — | — | COMPLETE |
| US-037 | Manually match or reject | FR-041 | — | via FR rows | — | — | COMPLETE |
| US-038 | Record an adjustment | FR-042 | — | via FR rows | — | — | COMPLETE |
| US-039 | Approve and finalize | FR-043 | — | via FR rows | — | — | COMPLETE |
| US-040 | Export reconciliation | FR-044, FR-052 | — | via FR rows | — | — | COMPLETE |
| US-041 | Connect WooCommerce | FR-045 | — | via FR rows | — | — | COMPLETE |
| US-042 | Receive store events reliably | FR-046 | — | via FR rows | — | — | COMPLETE |
| US-043 | Recover missed events | FR-047 | — | via FR rows | — | — | COMPLETE |
| US-044 | Handle failed jobs | FR-048 | `m6-jobs.int.test.ts` | via FR rows | — | — | COMPLETE |
| US-045 | See integration health | FR-049 | — | via FR rows | — | — | COMPLETE |
| US-046 | Overview dashboard | FR-051 | — | via FR rows | — | — | COMPLETE |
| US-047 | Explore a safe demo | FR-053 | `e2e/demo/demo.demo.ts` | E2E on the built demo (M8) | Inherits FR-053; [demo guide](demo/DEMO_GUIDE.md) | — | COMPLETE |
| US-048 | Handle a deletion request | FR-054 | — | via FR rows | — | — | COMPLETE |

### Screens (SCR) (21: COMPLETE 20 · NOT_APPLICABLE 1)

| ID | Screen | Route | Test / capture evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| SCR-01 | Sign in | `/sign-in` | auth.e2e, m1-screenshots | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-02 | Password reset | `/forgot-password`, `/reset-password` | auth.e2e | screenshots M1–M7 (Chromium) | Real email delivery depends on DR-018 (local dev-file mailer works) | — | COMPLETE |
| SCR-03 | Onboarding and invitation acceptance | `/onboarding`, `/invite`, `/register`, `/verify-email` | auth.e2e, invite.test | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-04 | Overview | `overview` | journey-m7, screenshots-m7 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-05 | Action Center | `action-center` | action-center.e2e, screenshots-m3/m7 | screenshots M1–M7 (Chromium) | Browser p95 at volume measured in M8 (A-08: p95 661 ms after `1b70e31`) | — | COMPLETE |
| SCR-06 | Exception detail | `action-center/:exceptionId` | action-center.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-07 | Orders list | `orders` | orders.e2e, keyboard-m2 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-08 | Order detail | `orders/:orderId` | orders.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-09 | Import wizard (orders / carrier status) | `orders/import`, `shipments/import` | orders.e2e, screenshots-m3 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-10 | Shipments list | `shipments`, `shipments/carriers` | screenshots-m3 | screenshots M1–M7 (Chromium) | No dedicated shipments E2E journey (covered by screenshot run + API tests) | P3 | COMPLETE |
| SCR-11/12 | Returns list / detail | `returns`, `returns/:returnId` | returns.e2e, screenshots-m4 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-13 | COD statements list | `cod` | cod.e2e, screenshots-m5 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-14 | Statement import and preview | `cod/import` | cod.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-15 | Reconciliation workspace | `cod/statements/:statementId`, `adjustments`, `fees` | cod.e2e, screenshots-m5 | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-16 | Analytics | — (KPI tiles on Overview) | — | — | Removed by approved decision DR-055 (F-33): KPIs live on the Overview | — | NOT_APPLICABLE |
| SCR-17 | Integrations | `integrations`, `connect`, `:integrationId` | integrations.e2e, woocommerce-local.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-18 | Jobs console | `integrations/jobs` | integrations.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-19 | Team and roles | `team` | auth.e2e, a11y.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-20 | Settings | `settings` | a11y.e2e, businessHours.test | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-21 | Audit log | `audit` | a11y.e2e | screenshots M1–M7 (Chromium) | — | — | COMPLETE |
| SCR-22 | System states and demo banner | 404/403/error/offline states; banner from the server (`GET /api/v1/meta`) | shell.test, `DemoBanner.test.tsx`, a11y.e2e, `demo.demo.ts` | screenshots M1–M8 (Chromium) | Banner now driven by server demo mode (M8, A-01) | — | COMPLETE |

### Database invariants (DB) (13: COMPLETE 13)

| ID | Invariant | Mechanism | Test Evidence | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| DB-01 | External order identity unique per workspace + source + integration | partial unique index | `imports.int.test.ts` [T-061] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-02 | Tracking number unique per workspace + carrier account (non-cancelled) | partial unique index | `shipments.int.test.ts` [T-065] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-03 | One active exception per incident key | partial unique index | `exceptions.int.test.ts` [T-069] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-04 | Return quantities never exceed delivered quantity | trigger + row lock | `returns.int.test.ts`, `returns.e2e.ts` [T-045, T-046] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-05 | Allocations never exceed line amount | trigger | `cod.int.test.ts`, `cod-rules.test.ts` [T-005, T-020] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-06 | Approver ≠ importer; adjustment approver ≠ creator, or ≠ submitter when the system created it (M5 as built) | check constraint | `cod.int.test.ts`, `cod.test.tsx` [T-017, T-010] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-07 | Finalized statements and their lines immutable | trigger | `cod.int.test.ts` [T-018] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-08 | Audit and history tables append-only | privileges + trigger | `returns.int.test.ts`, `security.int.test.ts` [T-041] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-09 | Currency = EGP for all money columns (MVP) | check constraints | `cod.int.test.ts`, `cod-rules.test.ts` [T-008] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-10 | ≥ 1 active OWNER per workspace | trigger | `members.int.test.ts`, `auth.e2e.ts` [T-035] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-11 | Webhook dedup per integration | unique index | `integrations.int.test.ts` [T-021, T-026] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-12 | Fee agreement ranges do not overlap | as built (DR-052 b): `unique(carrier_account_id, effective_from)` and `unique(carrier_account_id, version)`; ranges derived from consecutive versions; no `btree_gist` | `cod.int.test.ts`, `cod-rules.test.ts` [T-004] | Integration (real PostgreSQL) | — | — | COMPLETE |
| DB-13 | Statement line key unique per carrier account | partial unique index | `cod.int.test.ts` [T-006] | Integration (real PostgreSQL) | — | — | COMPLETE |

### Test cases (T) (78: COMPLETE 78 )

| ID | Case (layer) | Requirements | Test files | Runtime Verified | Gap | Priority | Status |
|---|---|---|---|---|---|---|---|
| T-001 | Simple exact (API+DB) | FR-039, FR-040 | `cod.int.test.ts`, `cod-rules.test.ts`, `cod.e2e.ts` | E2E | — | — | COMPLETE |
| T-002 | Short payout (API+DB) | FR-039 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-003 | Overpayment (API+DB) | FR-039 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-004 | Unknown fee (API+DB) | FR-038 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-005 | Partial payouts (API+DB) | FR-040 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-006 | Repeated payout line (API+DB) | FR-037 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-007 | Same tracking in different carriers/workspaces (API+DB) | FR-018 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-008 | Wrong currency (API+DB) | FR-039 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-009 | Negative payout (API+DB) | FR-042 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-010 | Return after paid (API+DB) | FR-034, FR-042 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-011 | Unknown delivery status (API+DB) | FR-039 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-012 | Statement corrected (API+DB) | FR-037 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-013 | Two approvers race (Concurrency) | FR-043 | `cod.int.test.ts`, `cod.e2e.ts` | E2E | — | — | COMPLETE |
| T-014 | Unconfigured tax/discount (API+DB) | FR-038 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-015 | Shared customer name/phone (API+DB) | FR-039 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-016 | Missing statement identifier (API+DB) | FR-041 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-017 | Separation of duties (API+DB) | FR-043 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-018 | Edit after finalize (DB) | FR-043 | `cod.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-019 | Exact parsing and fee rounding (Unit) | FR-037, NFR-019 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-020 | Property: conservation (Property) | FR-040 | `cod.int.test.ts`, `cod-rules.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-021 | Same webhook delivered 3× (FR-046) |  | `integrations.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-022 | Invalid / missing signature (FR-046) |  | `access.int.test.ts`, `integrations.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-023 | Out-of-order events (old `IN_TRANSIT` after `DELIVERED`; old order revision after newer) (FR-021, FR-046) |  | `m6-processor.int.test.ts`, `shipments.int.test.ts`, `m3-domain.test.ts` +1 | E2E | — | — | COMPLETE |
| T-024 | Same order and same `date_modified`, different payload (FR-046) |  | `m6-processor.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-025 | Event with no provider ID (FR-046) |  | `m6-harness.ts`, `m6-processor.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-026 | Two tenants, same event ID / payload claims other tenant (FR-046) |  | `integrations.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-027 | 10 MB body; malformed JSON; wrong content type (FR-046) |  | `integrations.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-028 | Outage then backfill (FR-047) |  | `m6-backfill.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-029 | Provider 429 with `Retry-After`; 5xx; timeout (FR-047) |  | `m6-backfill.int.test.ts`, `m6-integrations.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-030 | Poison job; worker crash after commit before completion mark; operator retries (FR-048) |  | `m6-jobs.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-031 | SSRF store URLs (FR-045) |  | `integrations.int.test.ts`, `m6-integrations.test.ts`, `integrations.e2e.ts` | E2E | — | — | COMPLETE |
| T-032 | Secret rotation / expired credential / ping topic (FR-045, FR-046) |  | `integrations.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-033 | 5 roles × every route (generated from route inventory) (FR-007) |  | `access.int.test.ts`, `m7-bola.int.test.ts`, `shell.test.tsx` +1 | E2E | — | — | COMPLETE |
| T-034 | Cross-tenant IDs for every resource type (FR-007) |  | `access.int.test.ts`, `m7-bola.int.test.ts`, `orders.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-035 | Member removed / role changed mid-session; last owner (FR-006) |  | `members.int.test.ts`, `auth.e2e.ts` | E2E | — | — | COMPLETE |
| T-036 | Login enumeration, throttling, lockout (FR-001) |  | `auth.int.test.ts`, `auth.e2e.ts` | E2E | — | — | COMPLETE |
| T-037 | Invitation expired / revoked / reused / accepted by an account whose verified email differs from the invited email; reset token reused (FR-003, FR-005) |  | `auth.int.test.ts`, `members.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-038 | PII masking per role; reveal audit; reveal rate limit (FR-016) |  | `orders.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-039 | Idempotency replay and key reuse (NFR-013) |  | `imports.int.test.ts`, `orders.int.test.ts`, `security.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-040 | Log redaction (NFR-008) |  | `m7-log-redaction.int.test.ts`, `security.int.test.ts`, `log-redaction.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-041 | Audit immutability (FR-008) |  | `security.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-042 | Anonymization (FR-054) |  | `m7-retention.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-043 | CSRF missing/wrong token; foreign Origin; mass-assignment fields (`workspaceId`, `status`, `approvedByUserId`); stored XSS payload in a note (SEC-006, SEC-011, SEC-012, FR-017) |  | `security.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-044 | MFA enforcement for approvals when policy on (FR-010) |  | `m7-mfa.int.test.ts`, `mfa.e2e.ts` | E2E | — | — | COMPLETE |
| T-045 | Partial return cap (FR-030) |  | `returns.int.test.ts`, `returns.e2e.ts` | E2E | — | — | COMPLETE |
| T-046 | Concurrent requests for last units (FR-030) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-047 | Received > approved (FR-033) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-048 | Refund decision > cap; shipping refund separate (FR-034) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-049 | Reopen rejected/cancelled (FR-035) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-050 | Cancel after received (FR-035) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-051 | Resolution without inspection when required (FR-034) |  | `returns.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-052 | Exchange instruction & refund decision semantics (FR-034) |  | `returns.int.test.ts`, `returns.e2e.ts` | E2E | — | — | COMPLETE |
| T-053 | axe scan on every screen and key states (empty, error, drawer open) (NFR-005) |  | `a11y.e2e.ts` | E2E | — | — | COMPLETE |
| T-054 | Keyboard-only Action Center triage (claim, open, resolve, close drawer) (FR-024) |  | `action-center.e2e.ts` | E2E | — | — | COMPLETE |
| T-055 | Dialog/drawer focus management (NFR-005) |  | `actionCenter.test.tsx`, `action-center.e2e.ts` | E2E | — | — | COMPLETE |
| T-056 | Live-region announcements for async results (NFR-005) |  | `action-center.e2e.ts` | E2E | — | — | COMPLETE |
| T-057 | Breakpoints 360/390/768/1024/1440/1920 and 200%/400% zoom (NFR-006) |  | `auth.e2e.ts`, `orders.e2e.ts` | E2E | Width-based zoom emulation; real browser zoom and devices NOT RUN | — | COMPLETE |
| T-058 | RTL / pseudo-locale on 4 key screens (NFR-007) |  | `keyboard-m2.e2e.ts`, `screenshots-m7.e2e.ts` | E2E + reviewed SS-11 capture (M8) | Mirrored layout on 4 screens, automated and reviewed visually (English copy in RTL; Arabic is V1.1) | — | COMPLETE |
| T-059 | Reduced motion (NFR-005) |  | `screenshots-m7.e2e.ts` | E2E | — | — | COMPLETE |
| T-060 | Non-colour status and contrast tokens (NFR-005) |  | `contrast.test.ts` | Unit/CI | — | — | COMPLETE |
| T-061 | Order CSV duplicates within file / vs existing (FR-012) |  | `imports.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-062 | Malformed CSV: BOM, Windows-1256, ragged rows, wrong delimiter, missing required columns (FR-012) |  | `imports.int.test.ts`, `shipments.int.test.ts`, `csv-import.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-063 | Formula injection in export (`=`, `+`, `-`, `@`, tab, CR) (FR-044, FR-052) |  | `cod.int.test.ts`, `imports.int.test.ts`, `m7-exports.int.test.ts` +2 | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-064 | Oversized / malicious file: 50 MB, 1M rows, zip renamed `.csv`, 10k-char cell (SEC-022) |  | `imports.int.test.ts`, `shipments.int.test.ts`, `csv-import.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-065 | Tracking uniqueness scoping (FR-018) |  | `shipments.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-066 | Unmapped status then mapping added (FR-020) |  | `shipments.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-067 | Cancel after handover (FR-015) |  | `shipments.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-068 | Delivery reversed (FR-021) |  | `shipments.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-069 | Exception lifecycle incl. duplicate rule trigger, reopen ≤/> 30 days (FR-022, FR-026) |  | `exceptions.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-070 | Concurrent claim (FR-025) |  | `exceptions.int.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-071 | SLA across DST change, holiday, Friday closure (FR-027) |  | `m7-kpis.int.test.ts`, `m3-domain.test.ts`, `m7-reporting.test.ts` +1 | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-072 | Demo guards (FR-053) |  | `demo.demo.ts`, `demo.int.test.ts`, `demo-target.test.mjs` | E2E on the built demo + integration (M8) | — | — | COMPLETE |
| T-073 | Performance fixture (NFR-001) |  | `scale-m3.int.test.ts` | Integration (real PostgreSQL) | Server side on perf-5k (M7) and browser end to end at volume (M8, an approximation of perf-5k: no shipments, statements or noisy neighbour) | — | COMPLETE |
| T-074 | Backup → isolated restore drill (NFR-009) |  | `backup-crypto.test.mjs`, `db-snapshot.test.mjs` | Unit/CI | — | — | COMPLETE |
| T-075 | Secret scanning in CI and pre-commit on a seeded fake secret (SEC-019) |  | `scan-secrets.test.mjs` | Unit/CI | — | — | COMPLETE |
| T-076 | Boot-time configuration validation (SEC-024) |  | `m7-production-start.int.test.ts`, `config.test.ts` | Integration (real PostgreSQL) | — | — | COMPLETE |
| T-077 | Supply-chain gate (SEC-025) |  | `check-audit.test.mjs` | Unit/CI | Gates run in CI; SBOM produced (A-07) | — | COMPLETE |
| T-078 | Module-boundary lint (NFR-016) |  | `lint-boundaries.test.ts` | Unit/CI | — | — | COMPLETE |
