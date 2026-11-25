# 14 — Portfolio case study: OrderBridge

| | |
|---|---|
| Status | **Filled from evidence (M8, 2026-11-22).** Every number below links to the file and commit it came from. Nothing here comes from a real merchant, customer or user session: none took place |
| Candidate | `main` at `ecfd425`: M8 merged as `975971e` ([PR #12](https://github.com/MohamedFawzy2004/orderbridge/pull/12), with [PR #11](https://github.com/MohamedFawzy2004/orderbridge/pull/11) as `e58d1c6`) and the premium redesign as `ecfd425` ([PR #14](https://github.com/MohamedFawzy2004/orderbridge/pull/14)). The final signature redesign (dark Logistics Intelligence workspace) and the final closure came in through [PR #15](https://github.com/MohamedFawzy2004/orderbridge/pull/15), merged as `cd2d45d` and released as [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio): [FINAL_SIGNATURE_REPORT](milestones/FINAL_SIGNATURE_REPORT.md), [FINAL_CLOSURE_REPORT](milestones/FINAL_CLOSURE_REPORT.md). Presentation package: [portfolio handoff](portfolio/PORTFOLIO_HANDOFF.md) |
| Data | Fictional only |

## 1. Summary

**Problem** (from [01 PRD](01_PRODUCT_PRD.md)). Small online shops in Egypt sell through a storefront, ship through couriers and are paid largely in cash on delivery, which the courier remits later, minus fees. The pain is not taking orders. It is the gaps between systems: failed deliveries nobody owns, returns tracked in notebooks, courier statements nobody checks line by line. The PRD's question is: *what went wrong, who is responsible, what should happen next, and how do we know it is resolved?* The pain itself is a **documented hypothesis**: the validation interviews were planned ([16](16_VALIDATION_INTERVIEW_GUIDE.md)) but have **not been conducted**.

**What was built.** A multi-tenant web application (React, Express 5, PostgreSQL 18) with:
- order intake by hand, by CSV import and from a WooCommerce store (signed webhooks, backfill, retry console);
- shipments with carrier events that may arrive twice or out of order;
- an **Action Center**: one queue of problems with owners, SLAs and resolutions;
- returns and exchanges with inspection and refund *decisions* (not payments);
- **COD reconciliation**: courier statement import, strict line matching, review, separation of duties, finalization and adjustments;
- roles, audit log, KPIs, exports, MFA, retention, backup and an isolated restore drill;
- a fictional demo mode.

Delivered in milestones M1–M8 ([17 roadmap](17_MILESTONE_ROADMAP.md); reports in [docs/milestones](milestones/)).

**Not built, on purpose** ([01 §6](01_PRODUCT_PRD.md), CLAUDE.md §3):
- No storefront, payments, bank refunds or inventory.
- No Shopify integration and no native mobile apps.
- No real carrier integration: Bosta is an adapter target, and the carrier in the demo is simulated.
- No Arabic copy: the layout is RTL-ready, and the Arabic strings are V1.1 (ADR-0008).
- No hosting.

## 2. Role and constraints

**Who did what.** Stated plainly, because it matters for how to read this project:

| | Product owner (the repository owner) | AI coding agent (Claude Code, Anthropic Claude models) |
|---|---|---|
| Product | Set the product brief and the engineering contract (`CLAUDE.md`, the planning kit in `docs/reference/`, the milestone prompts in `prompts/`) | Wrote the M0 planning documents from that brief: PRD, requirements, stories, UX spec, architecture, threat model, test strategy |
| Decisions | Approved or changed every milestone plan and decision (DR register, [18](18_DECISION_REGISTER.md) §2 records each approval with its date and wording) | Proposed options with trade-offs; applied the owner's answers |
| Code and tests | Reviewed and merged the pull requests (#1–#10), ran the project on their machine, gave the go-ahead for pushes, merges and downloads | Wrote the application code, the tests, the scripts and most documentation; ran the test suites and reported the results |
| Evidence | — | Captured the screenshots from the running app; reviewed its own work and recorded the defects found |

The git history shows this: 125 of the 132 commits up to the M8 candidate carry the `Co-Authored-By: Claude` trailer. All commits are under the owner's git identity. No other people worked on it. The work ran from 2026-11-08 to 2026-11-22, about two weeks of calendar time.

**Reviews that were not independent.** The security and COD reviews in M7 were run by fresh-context AI agents. They found real defects, which were fixed and tested ([M7 report §7](milestones/M7_REPORT.md)). They are **not** independent human reviews, and nothing in this repository should be read as a security audit or certification.

**Constraints:**
- Fictional data only.
- No live courier or provider accounts.
- A local WooCommerce store for the integration check.
- No paid services.
- No push, merge, deployment or download without the owner's explicit approval (CLAUDE.md §12).

## 3. Process

- **Discovery:** NOT CONDUCTED. The interview guide and pilot plan exist ([16](16_VALIDATION_INTERVIEW_GUIDE.md)). Market claims in [15](15_COMPETITOR_RESEARCH.md) are dated, sourced and limited to what the cited public pages showed.
- **Plan first:** M0 produced the requirements, five separate state machines, the threat model and a 78-case test matrix before any code ([M0 report](milestones/M0_REPORT.md)). Each later milestone was planned, reviewed by the owner, built in vertical slices and reported with its measured results.
- **Key decisions:**
  - [ADR-0001](decisions/ADR-0001-modular-monolith.md) modular monolith, not microservices.
  - [ADR-0002](decisions/ADR-0002-postgres-jobs-outbox.md) PostgreSQL-backed jobs, inbox and outbox, no queue broker.
  - [ADR-0003](decisions/ADR-0003-server-side-sessions.md) server-side sessions.
  - [ADR-0004](decisions/ADR-0004-money-minor-units.md) money as integer piasters.
  - [ADR-0005](decisions/ADR-0005-separate-state-machines.md) separate state machines for order, shipment, exception, return and reconciliation.
  - [ADR-0007](decisions/ADR-0007-carrier-adapter-csv-first.md) CSV-first carrier adapter.
- **Trade-offs I would revisit:**
  - The worker and API share one process image. That is fine for one merchant, but a host with several instances needs the per-process rate budgets moved to shared storage ([11 §2](11_DEPLOYMENT.md)).
  - Webhook-only sync relies on periodic backfill to catch missed events. That is the right default, but untested against a real store's failure modes.

## 4. Product walkthrough

Captured from the running fictional demo (built app, `DEMO_MODE=true`), Chromium 156.0.8078.4, commit `6defe1d`, locale en-GB, time zone Africa/Cairo, with axe and overflow checks on every capture ([SS README](milestones/m8-screenshots/ss/README.md), [metadata.json](milestones/m8-screenshots/ss/metadata.json)).

| Screen | Screenshot | Viewport | Role |
|---|---|---|---|
| Action Center, two issues past SLA | [SS-01](milestones/m8-screenshots/ss/SS-01.png) | 1440×900 | Operations manager |
| Action Center on a phone | [SS-02](milestones/m8-screenshots/ss/SS-02.png) | 360×780 | Support agent |
| Orders list, 5,000 orders, filtered | [SS-04](milestones/m8-screenshots/ss/SS-04.png) | 1920×1080 | Owner |
| Order with a storefront conflict | [SS-05](milestones/m8-screenshots/ss/SS-05.png) | 1024×768 | Operations manager |
| Order as a read-only viewer (masked contact) | [SS-06](milestones/m8-screenshots/ss/SS-06.png) | 390×844 | Viewer |
| CSV import preview with row diagnostics | [SS-07](milestones/m8-screenshots/ss/SS-07.png) | 1440×900 | Operations manager |
| Return with a quantity cap | [SS-08](milestones/m8-screenshots/ss/SS-08.png) | 768×1024 | Support agent |
| COD short payment and decision | [SS-09](milestones/m8-screenshots/ss/SS-09.png) | 1440×900 | Finance |
| Separation of duties on approval | [SS-10](milestones/m8-screenshots/ss/SS-10.png) | 1440×900 | Finance |
| Overview at 400 % zoom | [SS-12](milestones/m8-screenshots/ss/SS-12.png) | 320×256 CSS px | Owner |

**Final signature and closure (PR #15, merged as `cd2d45d`; owner approved the visual design on 2026-11-25).** The same app in its dark Logistics Intelligence design, last captured on `c2d313f` after the closure polish, with clean 1440×900 and 1920×1080 viewports, every map mode and the governorate drill-down ([closure index](milestones/final-closure-screenshots/README.md); the earlier [final signature set](milestones/final-signature-screenshots/README.md) has before/after pairs):

| Screen | Screenshot | Viewport |
|---|---|---|
| Overview: KPI strip, Egypt map (shipments per governorate of the address, not positions), highlights | [overview-viewport-1440](milestones/final-closure-screenshots/overview-viewport-1440.png) | 1440×900 |
| Overview on a phone | [overview-390](milestones/final-closure-screenshots/overview-390.png) | 390×844 |
| Order command center | [order-journey-viewport-1440](milestones/final-closure-screenshots/order-journey-viewport-1440.png) | 1440×900 |
| Action Center | [action-center-viewport-1440](milestones/final-closure-screenshots/action-center-viewport-1440.png) | 1440×900 |
| COD statement | [cod-statement-viewport-1440](milestones/final-closure-screenshots/cod-statement-viewport-1440.png) | 1440×900 |
| Right-to-left layout | [rtl-overview-1440](milestones/final-closure-screenshots/rtl-overview-1440.png) | 1440×900 |

How to run it yourself: [demo guide](demo/DEMO_GUIDE.md).

## 5. Engineering highlights

- **Money and state integrity:**
  - Money is integer piasters end to end. More than two decimals are refused; an absent amount is never treated as zero.
  - A COD line is `MATCHED` only when identity, currency, fee terms and amount all agree. Anything else is `NEEDS_REVIEW` with every failing reason listed.
  - Allocations can never exceed a line, even under concurrent manual matches: a database trigger enforces it, and an integration test races two matches.
  - Property-based tests (fast-check) check that money is conserved and that statuses agree with amounts (T-020).
  - The importer of a statement cannot approve it. This is enforced by the API and again by the database when queried as the application's own role.
  - Finalized statements are immutable; corrections are appended as adjustments.
- **Tenant isolation:**
  - Every workspace route checks active membership. A non-member gets 404, so a resource's existence is never revealed.
  - A permission matrix test runs over the full route inventory (T-033), with a sweep for cross-tenant object access (T-034).
  - External IDs are unique per workspace and source, never globally.
- **Integration reliability:**
  - Webhooks are verified with a constant-time HMAC over the raw body and stored in an inbox before acknowledgement.
  - Duplicates have no business effect, and out-of-order carrier events are held for review instead of overwriting state.
  - Failed jobs are searchable and retryable with audit.
  - Checked against a real local WooCommerce 11.3.0 store (INT-WOO-V01), including recovering a missed order through backfill ([M6](milestones/M6_INT_WOO_V01.md), [M7](milestones/M7_REPORT.md)).
- **Recovery:**
  - Encrypted backup (AES-256-GCM), then a restore drill into a new `*_restore_drill` database that is compared table by table.
  - In M8 the built app was started on the restored copy and a change made before the backup was visible to a signed-in user (Journey E).
- **Bugs the browser tests caught that API tests could not:**
  - R-066 (WebKit focus race).
  - R-069: Report a problem in the Action Center always failed, because the form sent no order and the API correctly refused that. Found by the Journey D end-to-end test; fixed with an order-number field.

## 6. Quality evidence

Gates on the closing commits ([M8 report](milestones/M8_REPORT.md) §8.4):

| Layer | Result |
|---|---|
| Unit (scripts, contracts, API, web) | 571 passed, 0 failed (scripts 26, contracts 25, API 294, web 226) |
| API integration on real PostgreSQL 18 | 328 passed, 0 failed, 1 skipped (opt-in `scale-m3` fixture, run in M7) |
| E2E, built app, Chromium | 38 passed, 8 skipped (opt-in screenshot captures; the local WooCommerce check runs separately and passed) |
| E2E, Firefox and WebKit | Firefox 38 passed, 8 skipped. WebKit 32 passed, 14 skipped (the same opt-in specs, plus the keyboard-only journeys WebKit cannot run). The return journey needed a 60 s budget on WebKit |
| Demo E2E (T-072, Journey E, screenshot cases) | T-072 2 passed, Journey E 1 passed, SS-01…SS-12 and the surfaces at six widths passed with 0 axe or overflow findings. Journey C on a real local WooCommerce 11.3.0 store passed |
| Static and security gates | Format, lint, types, OpenAPI, secret scan, dependency review and `security:audit` all pass; SBOM produced |

- **Accessibility:** axe (WCAG 2.0–2.2 A and AA tags) reports nothing on the twelve SS captures and the ten main surfaces at six widths; keyboard focus is visible on every Tab stop tested; reduced motion is honoured; reflow works at 200 % and 400 % zoom. **NOT RUN:** a manual screen-reader pass (needs a person with NVDA or VoiceOver, A-05).
- **Performance:** Browser timing at volume (A-08, [perf.json](milestones/m8-perf/perf.json)): built demo app in Chromium 156 at 1440x900, 5,000 orders and 600 open issues, measured in the page from navigation start to the first data row painted, 20 runs. Measured back to back on the same machine: before the route change in `1b70e31`, Action Center p95 1,228 ms ([before](milestones/m8-perf/perf-before-129f131.json)); after it, p50 607 ms and **p95 661 ms**. The 1 s baseline (NFR-002) is met and the 600 ms aspirational target is not. Orders list (unchanged control) p95 602 → 441 ms in the same two runs, so part of the gain is the machine. Throttled to slow 4G with CPU x4, the Action Center p95 is 1,870 ms. Server-side p95 on the full perf-5k fixture was 138 ms in M7. All on one laptop (i7-13650HX), so not a hosted figure.
- **Final signature gates** ([report](milestones/FINAL_SIGNATURE_REPORT.md) §2): unit 627 passed; integration 335 passed, 1 opt-in skipped; Chromium E2E 38 passed; demo reset, browser timing and Journey E pass; axe 0 violations; contrast test 100/100; bundle 536.3 of 560 KiB. Firefox and WebKit were not re-run for that phase.
- **Final closure gates** ([report](milestones/FINAL_CLOSURE_REPORT.md) §6): unit 658 passed; integration 335 passed, 1 opt-in skipped; E2E Chromium 38, Firefox 38, WebKit 32 passed (8, 8 and 14 opt-in or engine skips); demo reset, seed chronology, browser timing and Journey E pass; 37 axe scans with 0 violations. The first Firefox run since the redesign found a real keyboard focus drop after an order status change, fixed with a test (R-070). A back-to-back comparison showed the final build times the same as M8 and the redesign ([performance](milestones/final-closure-perf/README.md)).
- **Scorecard:** a self-assessment against [19](19_QUALITY_RUBRIC.md) is in the [Release Quality Passport](release/RELEASE_QUALITY_PASSPORT.md). It is the AI agent's assessment, not an independent one.

## 7. Outcomes

- **Pilot:** none conducted. No merchant has used OrderBridge.
- **Usability sessions:** none conducted ([plan and empty records](usability/USABILITY_STUDY.md)).
- **Limitations:**
  - Not hosted, so no HTTPS deployment, monitoring, alerting or scheduled backups.
  - No real carrier connection.
  - No counsel review of privacy and retention, which is required before any real data (HB-8).
  - No independent security or COD review.
  - Container image not scanned (owner decision pending).
  - English only.
- **Readiness:** portfolio and local-demo use only. **Not ready for real customer data** ([final acceptance report](FINAL_ACCEPTANCE_REPORT.md)).

## 8. Attribution

- **Libraries:** direct dependencies with their licences are listed in [DEPENDENCY_REVIEW](dependencies/DEPENDENCY_REVIEW.md). Production components are in the CycloneDX SBOM ([docs/release](release/sbom-production.cdx.json)): MIT, Apache-2.0, ISC and OFL-1.1 (bundled fonts).
- **AI assistance:** Claude Code (Anthropic) wrote most of the code, tests and documentation under the owner's direction (§2). Design guidance tools used during the build are named in the milestone reports (UI UX Pro Max for the design system; agent skills for process).
- **Data:** all names, stores, orders, phone numbers and amounts are invented.
