# Milestone M0 — Documentation, validation plan and architectural decisions

| Field | Value |
|---|---|
| Date / timezone | 2026-11-08, Africa/Cairo |
| Owner / implementer | Owner: project owner (approval pending). Implementer: Claude Code (Opus 5.5) |
| Git branch / exact commit SHA | `main` / **no commit exists** (repository initialized with no commits; every M0 file is untracked) |
| Machine / OS / Node / npm / DB / browser | Windows 11 Home 10.0.26300. Node/npm/DB/browser: **not used** (no code in M0) |
| Approved scope / PRD revision | **None approved yet.** All documents are PROPOSED revision 1 |
| Status | **PARTIAL** — documentation set complete and internally cross-checked; owner approval, independent review and validation interviews are outstanding |

Template: [reference/10 Template A](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md) plus sections A–J from `prompts/05_ORDERBRIDGE_M0_MASTER_PROMPT.md`.

---

## A. What was actually produced and inspected

**Inputs read:** `CLAUDE.md`, `docs/reference/07`–`10` (quality scorecard, UI/UX skills runbook, security/data/integrations spec, report templates), `prompts/05_ORDERBRIDGE_M0_MASTER_PROMPT.md`.

**External sources consulted (read-only, cited with checked date in [15](../15_COMPETITOR_RESEARCH.md)):** WooCommerce REST API and webhook documentation, OWASP ASVS 5.0.0 and API Security Top 10 2023, public competitor pages. Bosta developer documentation could **not** be read, so the Bosta adapter is SIMULATED (DR-010). Egypt Law 151/2020 is cited only as "requires counsel review".

**Skills used:**
- UI UX Pro Max 2.15.0: one `--design-system` query plus targeted searches. The output was used selectively, with deviations logged in DR-003 and noted in the design proposal.
- Addy agent-skills: used for process (spec → plan → ADRs).
- Impeccable: deliberately **not** used, because it is an after-implementation audit tool (runbook §1).

**Produced (30 files under `docs/` + `README.md`):**

| Requested deliverable | File(s) | Key IDs |
|---|---|---|
| PRD | [01_PRODUCT_PRD.md](../01_PRODUCT_PRD.md), [00_EXECUTIVE_SUMMARY.md](../00_EXECUTIVE_SUMMARY.md) | JTBD-1…6, N-1…N-7, H-01…H-10, KPI-01…KPI-08 |
| Requirements | [02_REQUIREMENTS.md](../02_REQUIREMENTS.md) | FR-001…FR-054, NFR-001…NFR-020, permission matrix, 5 state machines, BS-01…BS-17 |
| User stories | [03_USER_STORIES.md](../03_USER_STORIES.md) | US-001…US-048 (Given/When/Then) |
| UI/UX specification | [04_UX_SPECIFICATION.md](../04_UX_SPECIFICATION.md), [design/DESIGN_SYSTEM.md](../design/DESIGN_SYSTEM.md) | SCR-01…SCR-22, SS-01…SS-12 |
| Architecture | [05_ARCHITECTURE.md](../05_ARCHITECTURE.md), [decisions/ADR-0001…0008](../decisions/) | C4, DFD TB-1…TB-7, DF-1…DF-9 |
| Database ERD | [06_DATABASE_ERD.md](../06_DATABASE_ERD.md) | 43 tables + 1 view at M0 report time (45 + 1 view after [M0_FINAL_REVIEW](M0_FINAL_REVIEW.md)), DB-01…DB-13 |
| API contracts | [07_API_CONTRACTS.md](../07_API_CONTRACTS.md), [08_INTEGRATIONS.md](../08_INTEGRATIONS.md) | endpoint inventory §3.1–§3.9, outbox events |
| Security threat model | [09_SECURITY_THREAT_MODEL.md](../09_SECURITY_THREAT_MODEL.md) | TM-01…TM-30, SEC-001…SEC-040 |
| Test strategy | [10_TEST_STRATEGY.md](../10_TEST_STRATEGY.md) | T-001…T-074 (plus T-075…T-078 CI gate checks added in [M0_FINAL_REVIEW](M0_FINAL_REVIEW.md)) |
| Implementation roadmap | [17_MILESTONE_ROADMAP.md](../17_MILESTONE_ROADMAP.md) | M0–M8, M1 work package |
| Supporting | [11](../11_DEPLOYMENT.md), [12](../12_RISK_REGISTER.md), [13](../13_RELEASE_CHECKLIST.md), [14](../14_PORTFOLIO_CASE_STUDY.md) (template only), [15](../15_COMPETITOR_RESEARCH.md), [16](../16_VALIDATION_INTERVIEW_GUIDE.md) (NOT CONDUCTED), [18](../18_DECISION_REGISTER.md), [19](../19_QUALITY_RUBRIC.md), [REQUIREMENTS_TRACEABILITY.csv](../REQUIREMENTS_TRACEABILITY.csv) | R-001…R-022, DR-001…DR-023, 114 trace rows |

**Not produced and not claimed:** application code, schema or migration files, an OpenAPI file, CI configuration, screenshots, interview results, benchmarks, pricing validation, and legal conclusions.

## B. Proposed MVP scope and explicit non-goals

The full table with priority, dependencies and acceptance tests is in [02 §2](../02_REQUIREMENTS.md#2-release-scope-table-mvp--v11--v2).

**MVP, by milestone:**

| Milestone | Scope |
|---|---|
| M1 | Tenancy, auth and sessions, five roles, audit, design tokens and app shell |
| M2 | Manual and CSV orders, with list, detail and timeline |
| M3 | Shipments plus carrier-status CSV; exception detection; Action Center with SLA |
| M4 | Returns/exchanges with a refund **decision** only |
| M5 | COD statement import, matching, settlement status, and review/approval with separation of duties |
| M6 | WooCommerce signed webhooks, inbox, backfill, retry worker and DLQ console |
| M7 | MFA for OWNER/FINANCE, hardening, accessibility, performance, restore drill |
| M8 | Fictional demo |

**Later releases:**
- **V1.1:** live Bosta adapter, more courier CSV profiles, Arabic strings, return attachments.
- **V2:** Shopify, multi-currency, customer return portal, configurable roles.

**Non-goals:**
- Storefront, checkout, ERP, inventory, accounting ledger, tax.
- Payments, refunds, transfers or payouts. A refund decision is never a payment.
- Acting as a carrier or contacting customers.
- Native mobile apps, workflow builder, paid AI, microservices, Kafka or Kubernetes.
- Live Bosta without authorized access.

## C. Top 10 risks (ranked; full register in [12](../12_RISK_REGISTER.md))

| Rank | ID | Risk | Score (L×I) | Primary mitigation |
|---:|---|---|---:|---|
| 1 | R-001 | Problem not painful enough / no willingness to pay | 15 | 5 validation interviews before M4 (DR-015); thin scope |
| 2 | R-002 | Financial logic error → wrong approval or hidden discrepancy | 15 | Integer piasters; NEEDS_REVIEW default; separation of duties; 20 financial tests + 16 COD vectors; independent review |
| 3 | R-008 | Law 151/2020 obligations unmet for real data | 15 | Fictional-only until counsel review (DR-014) |
| 4 | R-003 | Courier or store builder bundles similar features free | 12 | Carrier-neutral value and audit trail; quarterly competitor check |
| 5 | R-004 | Provider APIs unavailable or changing | 12 | CSV-first (ADR-0007); quarantine; provider-change workflow |
| 6 | R-010 | Delivery capacity; effort ranges are guesses | 12 | Vertical slices; gates; cut scope before quality |
| 7 | R-011 | Courier statement formats vary | 12 | Versioned mapping profiles; preview + row diagnostics |
| 8 | R-019 | Out-of-order or ambiguous carrier events | 12 | Legal-transition algorithm; conflicts → review; raw history |
| 9 | R-007 | Cross-tenant data leak | 10 | Composite FKs; 404 on cross-tenant; negative matrix on every route |
| 10 | R-013 | Real data or secrets in demo, screenshots or logs | 10 | Fictional seed only; demo guard; secret scans; log-redaction tests |

## D. Unresolved assumptions and decisions requiring owner approval

All 23 decisions in [18_DECISION_REGISTER.md](../18_DECISION_REGISTER.md) are **PROPOSED**; none is approved.

**Needed before M1 starts:**

| ID | Decision | Proposed default |
|---|---|---|
| DR-002 | Design-system file | Promote to `docs/design/DESIGN_SYSTEM.md` |
| DR-003 | Fonts | Fira Sans + Noto Sans Arabic; Fira Code for IDs/amounts only |
| DR-005 | Default timezone | Africa/Cairo |
| DR-017 | Session lifetimes | Idle 12 h, absolute 7 d |
| DR-018 | Git hosting (for CI) | Owner selects; no purchase |
| DR-019 | Permission matrix; invitation expiry | Matrix as written; 7-day invitations |
| DR-022 | Commit the M0 docs | Owner reviews, then decides |

**Needed later (by milestone):**

| ID | Decision | Proposed default | Needed by |
|---|---|---|---|
| DR-004 | Currency | EGP only | M2 |
| DR-020 | SLA defaults | Sat–Thu 10–18; S1 4h / S2 8h / S3 16h / S4 40h | M3 |
| DR-023 | Reporting week | Sat–Fri | M3 |
| DR-015 | Validation gate | ≥ 3 of 5 interviews confirm recurring incidents | M4 |
| DR-007 | Returns resolution | Decision only; manual exchange instruction | M4 |
| DR-008 | Return attachments | Omit in MVP | M4 |
| DR-006 | COD approval | Approver ≠ importer | M5 |
| DR-016 | WooCommerce status mapping | As proposed | M6 |
| DR-010 | Carrier integration | CSV-first; Bosta simulated | M3/M6 |
| DR-009 | MFA | Required for OWNER and FINANCE before a real pilot | Pilot |
| DR-014 | Legal/privacy | Counsel review before any real data | Pilot |
| DR-021 | Retention periods | Subject to counsel | M7 |
| DR-001 | Codename | Working name only; trademark not cleared | Public demo |
| DR-011 | Shopify | V2 | — |
| DR-012 | Effort estimates | Ranges accepted as hypotheses | — |
| DR-013 | UI UX Pro Max plugin | Owner chooses user scope or project scope | — |

**Key unvalidated assumptions** ([01 §7](../01_PRODUCT_PRD.md#7-assumptions-register-summary)):
- H-01…H-10, covering pain frequency, willingness to pay, CSV availability from couriers, and order volumes of 50–1,000 per month.
- Pricing is **NONVALIDATED**.
- The COD formula is **contract-specific** and has not been checked against a real courier contract.

## E. Domain state machines and money invariants — status

| Item | Status | Where |
|---|---|---|
| Order, Shipment, Exception, Return state machines | DOCUMENTED (transition tables, actors, preconditions, illegal transitions, Mermaid) — **not implemented or tested** | [02 §6](../02_REQUIREMENTS.md#6-state-machines) |
| Reconciliation: three separate dimensions (matching / settlement / review) | DOCUMENTED | [02 §6](../02_REQUIREMENTS.md#6-state-machines), ADR-0005 |
| Enum consistency across 02 / 06 / 07 | CHECKED by script — consistent | §H |
| Money in integer piasters, string serialization, null ≠ 0, no FX, `CURRENCY_MISMATCH` → NEEDS_REVIEW | DOCUMENTED | [02 §7](../02_REQUIREMENTS.md#7-money-and-time-semantics), ADR-0004 |
| Fee rounding `(amount×bps+5000)/10000` | PROPOSED; must be checked against real contracts | 02 §7 |
| Expected remittance formula | PROPOSED, contract-specific, not universal | 02 §7, CLAUDE.md §7 |
| DB-level invariants (CHECKs, append-only triggers, composite tenant FKs) | DESIGNED (DB-01…DB-13) — Prisma feasibility spike pending in M1 (ADR-0006) | [06](../06_DATABASE_ERD.md) |
| 16 COD test vectors | MAPPED to tests T-001…T-020 — **NOT RUN** | [10](../10_TEST_STRATEGY.md) |

## F. UI screen map and design-system direction

**Screens:** 22 screens, SCR-01…SCR-22, organised into four groups. The Action Center (SCR-05) is the default landing screen.

| Group | Screens |
|---|---|
| Auth and onboarding | 01–03 |
| Operations | 04–12 |
| Finance | 13–15 |
| Admin and system | 16–22 |

**Design direction:** dense Swiss/minimal B2B style. All design choices are PROPOSED (DR-002, DR-003).
- **Colour:**
  - Neutral slate surfaces.
  - One action blue, #2563EB (5.17:1 on white).
  - Status colours used only for meaning.
  - Orange #EA580C used as a non-text brand accent only, because it measures 3.56:1 on white.
  - Contrast ratios were computed by script; they have not been browser-tested.
- **Layout and responsiveness:**
  - 8-pt spacing with density presets.
  - Tables turn into a row-detail pattern on mobile.
  - Breakpoints 360/390/768/1024/1440/1920, plus 200% and 400% zoom.
- **Language and RTL:** logical CSS for RTL and English-first i18n keys (ADR-0008).
- **Accessibility target:** WCAG 2.2 AA.

**Caveats:**
- The UI UX Pro Max RTL product search returned an off-topic match, so the RTL guidance is general fallback guidance, not a tool result.
- No screens exist; SS-01…SS-12 are screenshot test cases for M8 and must come from a running build.

## G. Dependency, cost and permission audit

| Item | Result |
|---|---|
| Packages installed for OrderBridge | **None** (no npm, no Docker, no database) |
| Global installs during M0 | **None** |
| Hooks / MCP servers registered | **None** in M0 |
| Cloud resources, domains, paid services | **None**; cost $0 |
| Live provider accounts touched | **None** (WooCommerce and Bosta docs read only) |
| Real customer data | **None**; all examples fictional |
| Credentials or secret files read | **None** |
| Remote repo, push, branch, merge, deploy | **None** |
| Earlier session setup (before M0, user-approved) | Addy agent-skills at user scope; Impeccable copied as a skill only into `.claude/` (no hooks, telemetry off); `git init -b main` with `.gitignore`. These are outside the M0 doc set; see DR-013 for plugin scope |

**Planned dependencies:** the full stack per CLAUDE.md §4. Versions are not chosen yet; they will be selected and pinned in M1 task 2 (a new "Version baseline" ADR).

## H. Checks executed and NOT RUN items

**Executed (read-only scripts and tools on the documents):**

| Check | Method | Result |
|---|---|---|
| ID uniqueness (FR, NFR, US, SEC, T, ADR, DR, R, KPI, SCR) | Python script | PASS. Counts: FR 54, NFR 20, US 48, SEC 40, T 74, DR 23, R 22, KPI 8, SCR 22, ADR 8 |
| Dangling ID references | Python script | PASS (one dangling reference to a ninth, never-written ADR found in 17 and fixed) |
| Relative Markdown links | Python script | PASS (re-run after this report was written) |
| Traceability CSV covers all FR, NFR and SEC IDs; every T-ID referenced | Python script | PASS (114 rows) |
| Edge-case minimums (≥ 40 total, ≥ 12 financial, ≥ 8 webhook, ≥ 8 auth/tenant, ≥ 6 returns, ≥ 6 UI) | Count | PASS (74 cases: 20 / 12 / 12 / 8 / 8, plus 14 other) |
| All 16 COD vectors mapped | Cross-reference | PASS |
| State and role enums consistent across 02 / 06 / 07 | Python script | PASS |
| Token contrast ratios | Python WCAG formula | Computed; values recorded in the design proposal |
| Mermaid syntax | Mermaid validation tool | **PARTIAL**: 4 of 17 diagrams validated, all valid (the sequence diagram failed once, was fixed and re-validated). **13 diagrams NOT RUN** |

**NOT RUN** (these cannot exist in M0; none counts as passed):
- lint, typecheck, unit, integration and E2E tests
- build, security scans, performance benchmarks
- backup and restore drill
- browser accessibility testing, screenshots
- provider sandbox tests (WooCommerce, Bosta)
- validation interviews
- independent security or COD review
- legal review
- ASVS line-level mapping (VERIFY-ASVS-01)

**Quality-gate table (Template A):**

| Command | Environment/DB | Passed | Failed | Skipped | Outcome |
|---|---|---:|---:|---:|---|
| lint | — | — | — | — | NOT RUN |
| typecheck | — | — | — | — | NOT RUN |
| web tests | — | — | — | — | NOT RUN |
| API integration | real PostgreSQL | — | — | — | NOT RUN |
| E2E browser tests | — | — | — | — | NOT RUN |
| security scans | — | — | — | — | NOT RUN |
| build | — | — | — | — | NOT RUN |
| performance | fixture T-073 | — | — | — | NOT RUN |
| backup/restore | isolated target | — | — | — | NOT RUN |

**Implementation score:** 0/100 (no implementation). The documentation is **not self-scored**; see [19](../19_QUALITY_RUBRIC.md).

## I. M1 work package and acceptance gate

M1 covers foundation work: scaffold, auth, sessions and CSRF, workspaces and invitations, the permission middleware with a negative matrix, audit, design tokens and shell, and a Prisma/SQL constraints spike. The task table is in [17 §5](../17_MILESTONE_ROADMAP.md#5-m1-work-package-proposed-awaiting-approval).
- **Effort:** 12–20 person-days (a hypothesis).
- **Tests:** T-033…T-037, T-039…T-041, T-043, T-053, T-060, run on real PostgreSQL in CI.

**M1 entry gate:**
1. The owner approves this document set, or lists changes.
2. The owner decides DR-002, DR-003, DR-005, DR-017, DR-018 (Git hosting), DR-019 and DR-022.
3. The owner explicitly authorizes M1, including dependency installation.

Until then: **no application code and no installs.**

**M1 exit:** the listed tests are green on real PostgreSQL in CI, and the M1 report has commands, counts, environment and SHA.

## Deviations, failures and blockers

| ID | Severity | Description | Impact | Proposed fix | Owner |
|---|---|---|---|---|---|
| M0-D1 | Medium | Bosta documentation not readable; no authorized access | Carrier adapter contract unverified | Keep SIMULATED; RS-01 sandbox task when access exists | Owner |
| M0-D2 | Low | 13 of 17 Mermaid diagrams not machine-validated | Possible render errors | Validate in M1 CI (mermaid-cli) or before commit | Implementer |
| M0-D3 | Medium | No validation interviews conducted | Product risk R-001 unmitigated | Run [16](../16_VALIDATION_INTERVIEW_GUIDE.md) before M4 | Owner |
| M0-D4 | Medium | No independent review of the doc set | Self-review bias | Owner or third-party review before approval | Owner |
| M0-D5 | Low | ASVS 5.0 mapped at chapter/topic level only | Requirement IDs may shift | VERIFY-ASVS-01 in M7 | Implementer |

## Open risk and traceability updates
- `docs/12_RISK_REGISTER.md` created: YES (R-001…R-022).
- `docs/REQUIREMENTS_TRACEABILITY.csv` created: YES (114 rows, all PLANNED).
- Deferred work: everything in M1–M8; there is no source of approval yet.

## J. Git worktree status and file list

- Branch `main`, **no commits**. Nothing committed or pushed in M0 (DR-022).
- `git status --short` at the end of M0 shows only untracked paths:

```
?? .claude/        (pre-M0: Impeccable skill copy)
?? .gitignore      (pre-M0)
?? .impeccable/    (pre-M0)
?? CLAUDE.md       (pre-existing, not modified)
?? README.md       (M0, new)
?? docs/           (M0, new — except docs/reference/, which pre-existed and was not modified)
?? prompts/        (pre-existing, not modified)
```

**Created in M0 (31 files):** `README.md` plus:
- `docs/00_EXECUTIVE_SUMMARY.md` … `docs/19_QUALITY_RUBRIC.md` (20 files)
- `docs/REQUIREMENTS_TRACEABILITY.csv`
- `docs/decisions/ADR-0001-modular-monolith.md`, `ADR-0002-postgres-jobs-outbox.md`, `ADR-0003-server-side-sessions.md`, `ADR-0004-money-minor-units.md`, `ADR-0005-separate-state-machines.md`, `ADR-0006-prisma-plus-sql-constraints.md`, `ADR-0007-carrier-adapter-csv-first.md`, `ADR-0008-i18n-rtl.md`
- `docs/design/DESIGN_SYSTEM.md`
- `docs/milestones/M0_REPORT.md` (this file)

**Modified or deleted:** none of the pre-existing files.

## Readiness recommendation
- **M0 accepted?** RECOMMEND YES for the documentation scope, conditional on owner review. The owner decides.
- **Portfolio, demo and production impact:** none. Nothing is runnable, and the case study stays a template.
- **Approvals required for the next step:** the M1 entry gate in §I.
- **No claim of passing a NOT RUN check is made anywhere in this document set.**

**STOP.** M1 has not started.
