# Release Quality Passport — OrderBridge M8 candidate

Template G ([reference/10](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-g--release-passport-summary)). Every line states what was run, on which commit and with what result. NOT RUN means not run.

| Field | Value |
|---|---|
| **Tag/commit SHA** | `main` `975971e9aed6ea3da6e6a4a5369bfae6471432cd` (PR #12 merge; PR #11 merged as `e58d1c6`). Application code last changed in `1b70e31`. No tag |
| **Date and environment** | 2026-11-22, Africa/Cairo. Windows 11 Home 10.0.26300; Intel i7-13650HX, 20 logical CPUs, 15.7 GB RAM; Node 24.19.0, npm 11.17.0; PostgreSQL 18.6 in Docker; Playwright 1.64.1 with Chromium 156, Firefox and WebKit as bundled |
| **Assessor and independence** | Claude (AI coding agent) that also built the release. **Not independent.** No human reviewer has assessed this candidate |
| **MVP scope built and scope deferred** | M1–M8 as approved ([17](../17_MILESTONE_ROADMAP.md)). The completeness audit ([FINAL_COMPLETENESS_AUDIT](../FINAL_COMPLETENESS_AUDIT.md)) has no MISSING or BROKEN row. Deferred by approved decision, not silently: Arabic copy (V1.1, ADR-0008), Shopify and native apps (V2), the Analytics screen (merged into Overview, DR-055). Blocked on the owner or a host: hosting, scheduled backups, image scan, counsel review, human screen-reader test |
| **Automated test evidence (counts/skips)** | See §1 |
| **Manual UI/accessibility checks** | AI review of the 12 SS captures and 10 surfaces × 6 widths on the running demo: 7 findings, all fixed (one by design). Manual screen-reader pass: **NOT RUN** (A-05). Usability sessions: **NOT RUN** ([study](../usability/USABILITY_STUDY.md)) |
| **Performance fixture + repeated scores** | Server side (M7, full perf-5k fixture): Action Center p95 138 ms. Browser timing at volume (A-08, [perf.json](../milestones/m8-perf/perf.json)): built demo app in Chromium 156 at 1440x900, 5,000 orders and 600 open issues, measured in the page from navigation start to the first data row painted, 20 runs. Measured back to back on the same machine: before the route change in `1b70e31`, Action Center p95 1,228 ms ([before](../milestones/m8-perf/perf-before-129f131.json)); after it, p50 607 ms and **p95 661 ms**. The 1 s baseline (NFR-002) is met and the 600 ms aspirational target is not. Orders list (unchanged control) p95 602 → 441 ms in the same two runs, so part of the gain is the machine. Throttled to slow 4G with CPU x4, the Action Center p95 is 1,870 ms. Server-side p95 on the full perf-5k fixture was 138 ms in M7. All on one laptop (i7-13650HX), so not a hosted figure. |
| **Dependency/image/secret/security scan results** | `security:audit`: no unreviewed high or critical advisory, production install clean. Dependency review: 52 direct dependencies pinned and reviewed. Secret scan: clean. SBOM: CycloneDX, [sbom-production.cdx.json](sbom-production.cdx.json). **Container image scan: NOT RUN** (Trivy and base-image downloads await the owner, D-4b). Security review by an independent person: **NOT RUN** |
| **Provider live vs mock integration status** | WooCommerce: verified against a real local store (WordPress 7.1.4, WooCommerce 11.3.0) in M6 and M7 (INT-WOO-V01); re-verified in M8 on `f83a3c7`: PASS, 1 test, 2.2 min. Never against a merchant's live store. Carrier: **simulated** (CSV status import and a fictional courier); Bosta is an adapter target only. Email: development file sink and demo log sink; no provider chosen (DR-018) |
| **Local vs hosted deployment validation** | Local only: the built app (`npm run build`) served by `demo:start` and by the E2E web server; the production container (`docker compose --profile app`) has **not been run or scanned** (it needs the base-image and Trivy downloads, D-4b). **No hosted deployment** (no HTTPS, proxy or cookie settings verified on a host) |
| **Backup/isolated restore and rollback drill** | Encrypted backup → restore drill into a new `*_restore_drill` database → table-by-table comparison: PASS with 0 differences (M7, twice; M8 Journey E). M8 also started the built app on the restored copy and confirmed the pre-backup change. Rollback rehearsal on a host: **NOT RUN** |
| **Known bugs, security risks and data handling gaps** | No known open P0 or P1 defect. Open: no independent security or COD review (HB-1, HB-2); no counsel review of privacy and retention (HB-8); HB-9 replay is needed only for a database with pre-M5 refund decisions; image not scanned; per-process rate budgets on a multi-instance host ([11 §2](../11_DEPLOYMENT.md)) |
| **Quality score /100** | **76 / 100, self-assessed** (§2). Below the 85 target. A score never overrides a blocker |
| **PORTFOLIO_READY** | **YES.** Real screenshots from the running app with commit and browser recorded, reproducible setup, honest case study, limitations labelled, secret scan clean ([final acceptance report §2](../FINAL_ACCEPTANCE_REPORT.md#2-verdicts)) |
| **LOCAL_DEMO_READY** | **YES**: isolated database and secrets, server-side restrictions, no outbound effects, reproducible reset, banner; T-072 and Journey E pass on `5ee4907` ([demo guide](../demo/DEMO_GUIDE.md)) |
| **PUBLIC_DEMO_READY** | **NO**: no host, HTTPS, live smoke, alert test or hosted rollback (DR-018) |
| **PRODUCTION_READY** | **NO.** No hosted staging, monitoring, incident or support process, counsel review, independent security review, real provider verification or pilot |
| **Hard blockers and resolution owner** | HB-1, HB-2: independent reviews (owner to commission). HB-3: manual walkthrough (a person). HB-5, HB-6 hosted parts, HB-7 real store: need hosting (DR-018, owner). HB-8: counsel (owner). [13 §1](../13_RELEASE_CHECKLIST.md) |
| **Owner sign-off / pending approvals** | Merge approved and done ("Yes, push and merge #11", "Yes, merge #12"). **Release sign-off pending**: the hands-on [owner acceptance checklist](../OWNER_ACCEPTANCE_CHECKLIST.md) (HB-3) is NOT RUN |

## 0. Final closure candidate (2026-11-25)

The table above records the M8 release on `main`. The final closure candidate on `feature/final-signature-release` (PR #15, merged as `cd2d45d`) was re-verified on 2026-11-25 ([FINAL_CLOSURE_REPORT](../milestones/FINAL_CLOSURE_REPORT.md)):

| Field | Final closure value |
|---|---|
| Commit | `c2d313f` (code); PR #15 head `c2c2619` (CI run 45558517267 success) merged as `cd2d45d` (main CI [run 45559791013](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45559791013) success) |
| Automated tests | Unit 658/658; integration 335 passed, 1 opt-in skipped; E2E Chromium 38, Firefox 38, WebKit 32 passed (8 / 8 / 14 skipped); demo T-072, chronology, A-08 and Journey E pass |
| Manual UI/accessibility | 128 captures reviewed by the AI agent; 37 axe scans with 0 violations; manual screen-reader pass **NOT RUN** ([NVDA walkthrough](../accessibility/NVDA_WALKTHROUGH.md) ready); usability sessions **NOT RUN** |
| Performance | A-08 Action Center p95 634 ms unthrottled. Interleaved back-to-back comparison: final build equals M8 and the redesign within noise ([evidence](../milestones/final-closure-perf/README.md)) |
| Scans | `security:audit`, secret scan (551 files) and dependency review PASS; no dependency added; image scan NOT RUN |
| Defects fixed | F-FC-1 focus drop after an order status change (P2, accessibility); F-FC-2 Firefox keyboard test; F-FC-3 CSP-refused inlined font; F-FC-4 demo chronology |
| Verdicts | FUNCTIONALLY_COMPLETE, SIGNATURE_UI_COMPLETE, PORTFOLIO_READY and LOCAL_DEMO_READY: **YES**. PUBLIC_DEMO_READY and PRODUCTION_READY: **NO**. PORTFOLIO_RELEASE_PUBLISHED: **YES** |
| Quality score | Not re-scored. The 76/100 self-assessment stands; none of the missing points (§2.1) can be earned by this phase |
| Release | [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio), GitHub pre-release on the release-record commit after `cd2d45d` |

## 1. Automated test evidence

Summary; the full table with commits and commands is in the [M8 report §3](../milestones/M8_REPORT.md#3-quality-gate-executions-on-the-final-candidate).

| Layer | Result |
|---|---|
| Unit (scripts, contracts, API, web) | 571 passed, 0 failed (scripts 26, contracts 25, API 294, web 226), `5ee4907` |
| API integration, real PostgreSQL 18.6 | 328 passed, 0 failed, 1 skipped (opt-in `scale-m3` fixture, run in M7), `5ee4907` |
| E2E Chromium / Firefox / WebKit | 38 / 38 / 32 passed; 8 / 8 / 14 skipped; 0 failed, `9ed098e` (skips: opt-in capture specs, INT-WOO-V01 run separately, and on WebKit the keyboard-only journeys its Tab model cannot run). F-M8-7: the WebKit return journey needed a 60 s budget (M8 report §8.4) |
| Journey C, real local WooCommerce 11.3.0 | 1 passed |
| Demo: T-072, Journey E, SS-01…SS-12, surfaces | 2 and 1 passed (`5ee4907`); 12 cases and 1 passed (`6defe1d`); 0 axe or overflow findings |
| Typecheck, format, lint, OpenAPI | PASS |
| Build and bundle | PASS, 528.0 KiB of 560 KiB (`5ee4907`) |
| Secret scan, `security:audit`, dependency review, SBOM | PASS, PASS, 52 reviewed, 123 components |
| CI on GitHub | PASS on `main` `975971e` ([run 45056602967](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45056602967), both jobs); also on the PR heads `66829af`, `129f131`, `4575b0c` |
| Container image scan | NOT RUN (D-4b) |

## 2. Quality score (doc 19 rubric), self-assessed

The assessor is the AI agent that built the release, so these scores are not independent. Anchors (doc 19): 60–79 % means main paths work with gaps; 80–89 % means strong and verified.

| Category | Max | Score | Why |
|---|---:|---:|---|
| Functional & workflow completeness | 20 | 17 | Every FR and US in scope COMPLETE in the audit; journeys A–E automated end to end per role; empty, error and permission states tested. Not higher: no user has done the journeys, and one journey was broken until M8 (R-069) |
| Backend & database integrity | 15 | 13 | DB-01…DB-13 enforced and tested on real PostgreSQL; race tests (approvals, allocations, imports, returns); keyset pagination; integer money with property tests. Not higher: no independent COD review |
| Integrations & sync reliability | 15 | 11 | HMAC over raw bytes, inbox and outbox, dedup, out-of-order handling, backfill, failed-job console, a real local WooCommerce store. Not higher: carrier simulated, no live store, Template E owner sign-off pending |
| Security & privacy | 15 | 11 | Route-inventory permission matrix, cross-tenant sweep, CSRF and Origin checks, MFA step-up, retention, audit, scans in CI. Not higher: no independent review, image not scanned, counsel review missing, five SEC rows blocked on hosting or the owner |
| UI/UX & accessibility | 15 | 11 | Token design system, all SCR states, axe clean on 12 SS cases and 10 surfaces at 6 widths, keyboard and zoom checked, RTL layout. Not higher: no manual screen-reader pass, no usability sessions, English only |
| QA & performance | 10 | 7 | Three engines locally, server-side perf fixture (M7), browser timing at volume (M8, an approximation of the fixture), flake fixed (R-066). Not higher: CI runs Chromium only (A-10), browser timing not on the full fixture |
| DevOps & recovery | 5 | 2 | Reproducible local setup and build, health endpoints, isolated restore drill with the app started on the copy. No staging, alerting or rollback rehearsal |
| Documentation & portfolio | 5 | 4 | Docs current with the traceability CSV and audit; honest case study, real screenshots, demo guide, diagrams. Self-assessed, so not given full marks |
| **Total** | **100** | **76** | |

### 2.1 Where the missing 24 points are

The rows add up to the 24 missing points (Functional 3, Backend 2, Integrations 4, Security 4, UI/UX 4, QA 3, DevOps 3, Documentation 1). None of these can be earned by more code or more automated tests in this repository. Each needs a person, a host, an independent reviewer or an owner decision. They are not claimed.

| Needed | Categories and points it holds back | Status |
|---|---|---|
| **Human testing:** usability sessions with operators, a manual screen-reader pass (A-05) | UI/UX 3; Functional 2 | NOT RUN ([usability study](../usability/USABILITY_STUDY.md)) |
| **Real merchant validation:** a pilot merchant's real store and carrier account, real statements | Integrations 3; Functional 1 | NOT RUN (needs an authorized merchant; R-038) |
| **Independent security review** of the API and the authorization matrix | Security 2 | NOT RUN (M7 reviews were by an AI agent, not independent) |
| **Independent COD review** of the money and reconciliation rules | Backend 2 | NOT RUN (HB-2) |
| **Container image scan** (Trivy) and a container run (D-4b) | Security 1 | NOT RUN (owner answered "not yet") |
| **Hosting and operations:** staging, HTTPS, scheduled backups, alerting, a rollback rehearsal (DR-018) | DevOps 3 (the host-dependent SEC rows also wait on this) | NOT RUN (no host chosen) |
| **Legal and privacy assessment** by counsel (DR-014, HB-8) | Security 1 | NOT RUN |
| **CI on three engines** (A-10, owner decision) and timing on the full perf-5k fixture | QA & performance 3 | CI runs Chromium only; local runs cover Firefox and WebKit |
| **Template E owner sign-off** for the store integration; Arabic copy (V1.1, ADR-0008) | Integrations 1; UI/UX 1 | Owner / later version |
| **Independent review of the documentation** | Documentation 1 | Self-assessed |
