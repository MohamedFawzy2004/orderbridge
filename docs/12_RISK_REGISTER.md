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

## Top 10 (by score, then impact)

R-001 (15), R-002 (15), R-008 (15), R-003 (12), R-004 (12), R-010 (12), R-011 (12), R-019 (12), R-007 (10), R-013 (10).
