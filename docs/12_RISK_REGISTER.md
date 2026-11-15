# 12 — Risk Register

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) |
| Date | 2026-11-08 |
| Scale | Likelihood (L) and Impact (I): 1 = low … 5 = very high. Score = L × I. Owner = accountable person (default: product owner = repository owner). |

| ID | Risk | L | I | Score | Mitigation | Trigger / early signal | Owner | Status |
|---|---|---|---|---|---|---|---|---|
| R-001 | Problem not painful enough / no willingness to pay (N-1) | 3 | 5 | 15 | Interviews before M4 (DR-015); KPI gate; keep scope thin | < 3 of 5 merchants report recurring incidents | Owner | OPEN |
| R-002 | Financial logic error leads to wrong approval or hidden discrepancy | 3 | 5 | 15 | Integer money, NEEDS_REVIEW default, SoD, immutable approvals, 20 financial tests, property tests, independent review of COD module before pilot | Any failing T-001…T-020; reviewer findings | Owner / Backend | OPEN |
| R-003 | Courier or store builder bundles similar features for free (N-2) | 3 | 4 | 12 | Carrier-neutral value; audit trail; fast pilots; monitor competitor pages quarterly | Competitor announcement | Owner | OPEN |
| R-004 | Provider APIs unavailable or change (Bosta unknown; WooCommerce version drift) | 4 | 3 | 12 | CSV-first (ADR-0007); quarantine + change workflow ([08 §8](08_INTEGRATIONS.md)); INT-WOO-V01 | Schema validation failures; docs unreadable | Backend | OPEN |
| R-005 | WooCommerce disables webhook after repeated failures → silent data gap | 3 | 3 | 9 | Fast 200 after persistence; health page; backfill sync every 30 min | consecutive failures > 2 | Backend | OPEN |
| R-006 | Merchants unwilling to share store credentials | 3 | 3 | 9 | Read-only keys; CSV path; transparency page on data use | Interview F3 answers | Owner | OPEN |
| R-007 | Cross-tenant data leak | 2 | 5 | 10 | SEC-007/008/034; composite FKs; T-033/T-034 on every route; independent security review before real pilot | Any failing tenant test | Backend | OPEN |
| R-008 | Legal/privacy obligations under Law 151/2020 not met (licensing, transfer, DPO, breach notice) | 3 | 5 | 15 | No real data until counsel review (DR-014); minimization; hosting choice after advice | Counsel feedback | Owner | OPEN — blocks pilot |
| R-009 | Scope creep (inventory, payments, Shopify, AI) | 3 | 3 | 9 | Change-request template H; MVP table in [02 §2](02_REQUIREMENTS.md#2-release-scope-table-mvp--v11--v2) | Requests outside MVP | Owner | OPEN |
| R-010 | Delivery capacity: small team, many workflows; effort ranges are guesses | 4 | 3 | 12 | Vertical slices; milestone gates; reduce scope before quality | Milestone > upper effort range | Owner | OPEN |
| R-011 | Courier statement formats vary/change, breaking imports | 4 | 3 | 12 | Versioned mapping profiles; preview + diagnostics; RS-05 samples | Import error rate spikes | Backend | OPEN |
| R-012 | Supply-chain compromise (npm, Claude skills/MCP/hooks) | 2 | 4 | 8 | SEC-025, SEC-039; lockfiles; review before install; minimal deps | Scanner alert; unexpected hook | Owner | OPEN |
| R-013 | Real data or secrets leak into demo, screenshots or logs | 2 | 5 | 10 | Fictional seed only; demo guard; secret scans; log redaction tests | Scan findings | Owner | OPEN |
| R-014 | Accessibility/RTL debt accumulates | 3 | 3 | 9 | Design system rules; axe in CI from M1; RTL smoke from M1 | axe violations trend | Frontend | OPEN |
| R-015 | Performance degrades at volume (timeline unions, Action Center) | 2 | 3 | 6 | Keyset pagination; indexes from EXPLAIN; perf fixture T-073 | p95 > baseline | Backend | OPEN |
| R-016 | Codename conflicts with an existing trademark | 3 | 2 | 6 | Working name only (DR-001); clearance before any public demo/domain | Search result / notice | Owner | OPEN |
| R-017 | Backup restore fails when needed | 2 | 5 | 10 | Restore drill per release candidate (T-074) | Drill failure | DevOps | OPEN |
| R-018 | Secret leakage (keys in repo/env dumps) | 2 | 5 | 10 | SEC-018/019/020; rotation runbook | Secret scan alert | DevOps | OPEN |
| R-019 | Out-of-order or ambiguous carrier events produce wrong shipment state | 3 | 4 | 12 | Event algorithm §6.2; conflicts → review; raw history kept | ORDERING_CONFLICT volume | Backend | OPEN |
| R-020 | Concurrent edits cause lost updates | 2 | 4 | 8 | Optimistic versions; row locks; race tests | 409 rate; race test failure | Backend | OPEN |
| R-021 | Mermaid/doc drift: docs diverge from implementation | 3 | 2 | 6 | Traceability CSV updated per slice; OpenAPI generated from contracts | Review finds mismatch | Owner | OPEN |
| R-022 | Development machine environment issues (Windows, SSH host key for GitHub seen during tool install) slow CI/remote setup | 2 | 2 | 4 | HTTPS remotes; documented setup in M1 | Setup failure | Owner | OPEN |
| R-023 | Login throttle and lockout state is in process memory: lost on restart and not shared between instances, so a multi-instance deployment weakens SEC-003 | 2 | 3 | 6 | Move throttle state to PostgreSQL before staging (M7); keep single instance until then | More than one API instance planned | Owner / Backend | OPEN (M1) |
| R-024 | Dense tables (orders, shipments, COD lines) repeat the M1 Audit-log problem: key columns off-screen on phones | 3 | 3 | 9 | Shared "table + phone row list" component before M2 (M1_UI_AUDIT P2-2); 360 px E2E check per new table | New table without a phone layout | Owner / Frontend | MITIGATED (M2): shared `DataTable`; audit log and orders list tested at 360/390 px |
| R-025 | Single web bundle (609 kB, 187.5 kB gzip at M1) grows with every module and slows first load on mobile networks | 3 | 2 | 6 | Route-level code splitting; bundle-size budget in CI | Main chunk above 250 kB gzip | Owner / Frontend | MITIGATED (M2): lazy routes; initial JS 504 KiB raw / 158 KiB gzip; CI budget 560 KiB |

## Top 10 (by score, then impact)

R-001 (15), R-002 (15), R-008 (15), R-003 (12), R-004 (12), R-010 (12), R-011 (12), R-019 (12), R-007 (10), R-013 (10).

## M1 updates (2026-11-08)

- **R-012 (supply chain):** M1 added exact pins, one lockfile, npm `allowScripts`, a dependency review table enforced by `npm run security:deps-reviewed`, the secret scanner and an `npm audit` high gate. Open: GitHub Actions are referenced by version tag, not commit SHA; one moderate dev-only advisory (minimatch, via ESLint). A third-party agent skill folder (`.agents/skills/impeccable/`) appeared in the working tree during M1; it is excluded from lint/format and its contents were not reviewed. Status stays OPEN.
- **R-022 (development environment):** observed in M1: Docker Desktop was not running after a machine restart; Playwright's bundled Chromium build was not installed (download needs owner approval), so local E2E used installed Microsoft Edge; a stale process kept port 3000 busy, so tests use port 3100. Status stays OPEN.
- New: R-023, R-024, R-025 (above).

## M2 updates (2026-11-08)

- **R-024 (phone tables):** mitigated. `apps/web/src/components/DataTable.tsx` shows every column as a row list below 768 px; the audit log uses it, the orders list has its own card view. Playwright checks both at 360/390 px with no page overflow. Each new table in M3+ still needs the same 360 px check.
- **R-025 (bundle):** mitigated. Initial JS fell from one 609 kB file to 504 KiB raw / 158 KiB gzip (entry + modulepreload). `npm run check:bundle` fails CI above 560 KiB raw. The budget is raw size, so it is not a page-load measurement on a slow network (not run).
- **R-002 (financial logic):** for orders only, money is integer minor units end to end (shared parser, strings in JSON, `bigint` in the database, ESLint ban on float helpers in money files, DB checks). COD settlement is M5 and unchanged.
- **R-012 (supply chain):** `npm audit` reports 10 **moderate** advisories, all in the dev-only ESLint toolchain (`minimatch` via `eslint` and `typescript-eslint`). The CI gate is `high`, so it passes. The suggested fix (`npm audit fix --force`) downgrades ESLint to 9 and is a breaking change; not applied. Owner decision.
- **New R-026:** import files are stored in the database (`import_batches.file_bytes`) and import rows keep raw row JSON, which can contain customer PII. The planned 90-day retention (NFR-011, DR-021) has **no purge job yet**. L 3, I 3, score 9. Mitigation: retention job before any real-data pilot (M7). Owner / Backend. OPEN.
- **New R-027:** the order timeline is returned unpaginated (DR-035). Fine for M2 volumes; shipment events in M3 could make it large. L 3, I 2, score 6. Mitigation: cursor before M3 events land. Owner / Backend. OPEN.

## M2 hardening updates (2026-11-09)

- **R-027 (timeline size):** **CLOSED.** The order timeline is cursor-paginated (DR-035(b) approved 2026-11-09): 50 entries per page by default, keyset on exact database time and id, signed cursor bound to the order. Evidence: `orders.int.test.ts` "order timeline pages" pages 120 entries written within one millisecond in 18 pages of 7 with no gap or repeat (it fails with a millisecond cursor); E2E shows 50 of 63 then all 63.
- **New R-028 (raw PII in import review):** the import rows endpoint and the error-report CSV return the uploaded cell values unmasked, including full phone numbers and street addresses, to roles with `order.import` (OWNER, OPERATIONS_MANAGER). Both roles may also reveal contact details, so this is not privilege escalation, but these views bypass the per-reveal audit and the reveal rate limit, and error-report downloads are not audited. L 2, I 3, score 6. Options for the owner: accept for M2; mask phone and address in the rows view and audit error-report downloads; or restrict both to the uploader. **Owner decision needed**; no behaviour changed. Owner / Backend. OPEN.
- **R-028 update (same day):** **MITIGATED** after the owner chose the recommended option (DR-036). The review list returns mapped columns only, with the phone masked and the street line hidden; unmapped columns are never returned. The error report keeps the original cells but needs `customer.pii.reveal` as well as `order.import`, counts against the per-user reveal limit and is audited (`import.error_report.downloaded`, security category, no values). Every import response is `no-store`. Evidence: `import-pii.int.test.ts` (6 tests; each control fails its test when removed). Residual: 3 raw sample rows in the batch response for column mapping (accepted, DR-036), and stored raw rows until R-026 lands.
- **R-026 (import retention):** unchanged and OPEN. Also covers `mapping_profiles`, which hold column names only (no row values).

## M3 updates (2026-11-10)

Evidence is local on `feature/m3-shipments-exceptions` (not pushed); see [M3_REPORT.md](milestones/M3_REPORT.md).

- **R-015 (performance at volume):** partly **MITIGATED** for the Action Center. Opt-in fixture `scale-m3.int.test.ts` (`M3_SCALE=1`): 5,000 orders, 3,000 shipments, 12,000 carrier events, 600 exceptions, built through the real write paths. 113 timed requests (about 20 first-page requests for each of the five views, plus a 12-page cursor walk of "All open"): p50 39 ms, **p95 149 ms**, max 228 ms against the 1 s target (NFR-002), on one laptop (i7-13650HX, 20 threads, 15.7 GB RAM, Windows 11, PostgreSQL 18.6 in Docker). At this size PostgreSQL chose a sequential scan (600 rows, 0.86 ms) rather than `exceptions_action_center_idx`; the index is unproven until a larger table. Not measured: NFR-001 for the shipments list, concurrent users, CI hardware. CI does not run this fixture (25-minute job limit).
- **R-019 (out-of-order carrier events):** **MITIGATED** in code. FR-021 decision: older events stored as not applied, reversal and RTO rules, ambiguous terminal outcomes raise `ORDERING_CONFLICT` for review (T-023, T-068). Still OPEN for real provider data: no real carrier format has been seen (DR-010).
- **R-020 (lost updates):** **MITIGATED** for M3 rows: `expectedVersion` on every write; concurrent claim gives exactly one owner and one 409 `ALREADY_CLAIMED` (T-070).
- **R-004 (provider APIs):** unchanged and OPEN. M3 adds the adapter seam (FR-050) with a generic CSV adapter and a **simulated** Bosta adapter on an invented layout only.
- **New R-029 (worker throughput):** the worker handles delivery jobs one transaction at a time. Building the fixture, it drained about 12,000 carrier events' jobs in 207 s (~58 events/s). Far above pilot volumes (≤ 1,000 orders/month per merchant, hypothesis), but a large carrier file delays new exceptions by minutes. L 2, I 2, score 4. Mitigation if it matters: batch rule evaluation per shipment, or several worker processes (claiming is already `SKIP LOCKED`). Owner / Backend. OPEN.
- **R-029 update (2026-11-11):** after the set-based relay (DR-048) the scale fixture drained 13,200 events across two workspaces in 98.7 s (~134 events/s). Still one transaction per delivery job; still OPEN, re-measure before WooCommerce sync (M6).
- **New R-030 (relay transaction size, found and fixed in M3):** the first outbox relay made two round trips per event and consumer inside one transaction and timed out at 5 s on a 2,000-event batch, so a large import would have stalled all exception rules. Fixed with a set-based insert and explicit transaction limits (`3d26ad4`). L 1, I 4, score 4. **MITIGATED**; the fixture is the regression check, but it is opt-in and not run by CI.
- **New R-031 (initial bundle growth):** initial JS is 526.4 KiB raw / 164.6 KiB gzip after M3 (504 KiB at M2) against the 560 KiB CI budget. Two more milestones at this rate would breach it. L 3, I 2, score 6. Mitigation: lazy-load the Action Center drawer and settings tabs before M4 if the budget is approached. Owner / Frontend. OPEN.
- **R-026 (import retention):** unchanged and OPEN; carrier-status files are kept the same way as order files.

## M4 updates (2026-11-11)

Evidence is local on `feature/m4-returns`; see [M4_REPORT.md](milestones/M4_REPORT.md).

- **R-001 (building something merchants do not need):** unchanged and **OPEN**. DR-049: M4 was built for the fictional-data portfolio without the 5 interviews (DR-015 NOT CONDUCTED); the interviews are a hard gate before any real-customer pilot.
- **R-015 (performance at volume):** the M3 scale fixture passes on M4 code (2026-11-11, run alone: 377 s to build the fixture and run its timed requests, all within the 1 s p95 target). Returns lists are not measured at volume (M4_FINAL_REVIEW F-13). Still partly mitigated.
- **R-020 (lost updates):** **MITIGATED** for returns and the return policy: `expectedVersion` on every write (409 `VERSION_CONFLICT`), quantity caps under row locks plus a DB trigger (T-046).
- **R-031 (initial bundle growth):** initial JS is **540.5 KiB raw / 168.6 KiB gzip** after M4 (526.6 KiB after M3) against the 560 KiB budget: 96.5 % used, 19.5 KiB left. The returns pages are lazy-loaded routes; the M4 strings (`en-m4.ts`) and shared UI code load with the initial bundle. L 4, I 2, score 8. Mitigation before M5 adds its screens: split translations per milestone and lazy-load the settings tabs and dialogs; do not raise the budget without owner approval. Owner / Frontend. OPEN.
- **New R-032 (overlapping queries on one connection):** Prisma loads several `include` relations in parallel inside an interactive transaction; pg 8.23.1 only warns, pg 9 will refuse. Seen in the shipments, exceptions and returns integration files; predates M4 (M4_FINAL_REVIEW F-4). L 2, I 4, score 8. Mitigation: keep `pg` pinned (exact pin in place, dependency review gate); before any pg 9 upgrade, switch the affected reads to separate queries or a join-based relation load and re-run the integration suite with `--trace-deprecation`. Owner / Backend. OPEN (M7).
- **New R-033 (refund decisions before COD reconciliation exists):** M4 records refund decisions but no COD adjustment (M5 not built). A decision recorded for an order whose COD was already paid out has no compensating adjustment until M5 consumes `return.resolution_recorded` (amounts, payment method, `moneyMoved: false`) including events written before M5 existed. L 3, I 3, score 9. Mitigation: M5 must read existing resolutions or replay the outbox events on first run; the UI says no money has moved. Owner / Backend. OPEN until M5.

### Premium UI branch update (2026-11-14, `feature/orderbridge-premium-ui`, not merged)

- **R-031 (initial bundle growth):** initial JS is **550.5 KiB raw / 171.4 KiB gzip** with the Control Tower redesign. That is 98.3 % of the 560 KiB budget, 9.5 KiB left. The growth comes from the shell and the `en-ui` strings, which load with the initial bundle; the Overview page is a lazy route. L 4, I 2, score 8. Mitigation before M5: move `ov.*`, `oj.*` and `brief.*` strings into the lazy routes, and split translations per milestone; do not raise the budget without owner approval. Owner / Frontend. OPEN.
- **New R-034 (overview numbers read as totals):** overview modules are built from the first ≤ 100 records of each list. Readers could take a sample for a total. L 2, I 3, score 6. Mitigation: each module labels samples, uses exact server counts where they exist, and shows "not loaded" instead of undercounting (DESIGN_SYSTEM §9.4, unit tests in `overview/model.test.ts`). The server aggregate (CONTROL_TOWER.md C-1) removes the sample limit. Owner / Frontend. OPEN.

## M5 updates (2026-11-15)

Evidence is local on `feature/m5-cod`; see [M5_REPORT.md](milestones/M5_REPORT.md).

- **R-001:** unchanged, **OPEN**. M5 was built for the fictional-data portfolio; the DR-015 interviews remain a hard gate before any real pilot.
- **R-031 (initial bundle growth):** **552.8 KiB raw / 172.0 KiB gzip** of 560 KiB after M5 (98.7 %). COD strings live in a lazy bundle (`en-cod.ts`, registered when a COD module loads); only the 8 COD audit labels load eagerly. Still OPEN; M6/M7 must keep new strings lazy and must not raise the budget without approval.
- **R-033 (refund decisions before COD reconciliation):** **PARTLY MITIGATED.** The `cod.refund_proposals` consumer turns every new `return.resolution_recorded` refund decision on a paid-out shipment into a DRAFT adjustment proposal (T-010). Outbox events published before the consumer existed are not replayed, because the dispatcher fans out unpublished rows only. No real data exists (fictional demo, resettable database). Before any real pilot: a one-off backfill that reads existing resolutions. Owner / Backend. OPEN.
- **New R-035 (one committed file per import kind):** the M2 index refused a byte-identical COD statement from a second carrier and every corrected reissue; fixed for `COD_STATEMENT` by migration `20261115130000`. Shipment status files keep the M2 rule, so two carriers sending byte-identical status files would be refused as a duplicate. L 1, I 2, score 2. Mitigation: carrier-scoped rule if it occurs. Owner / Backend. OPEN (V1.1 backlog).
- **New R-036 (fee models):** only `COLLECT_FULL_DEDUCT_FEES` (fixed + percent) exists; failed-delivery fees, VAT and other deductions always go to `NEEDS_REVIEW` (`UNCONFIGURED_DEDUCTION`). Safe, but a real carrier contract could make most lines manual. L 3, I 2, score 6. Mitigation: confirm real contract shapes in the DR-015 interviews before adding models. Owner / Product. OPEN.
