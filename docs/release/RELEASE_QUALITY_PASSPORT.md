# Release Quality Passport — OrderBridge M8 candidate

Template G ([reference/10](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-g--release-passport-summary)). Every line states what was run, on which commit and with what result. NOT RUN means not run.

| Field | Value |
|---|---|
| **Tag/commit SHA** | Code and tests: `{{SHA}}` on `feature/m8-completion` (local; stacked on `fix/route-focus-test-race` `66829af`; base `main` `4fe134a`). No tag. Not pushed |
| **Date and environment** | 2026-11-22, Africa/Cairo. Windows 11 Home 10.0.26300; Intel i7-13650HX, 20 logical CPUs, 15.7 GB RAM; Node 24.19.0, npm 11.17.0; PostgreSQL 18.6 in Docker; Playwright 1.64.1 with Chromium 156, Firefox and WebKit as bundled |
| **Assessor and independence** | Claude (AI coding agent) that also built the release. **Not independent.** No human reviewer has assessed this candidate |
| **MVP scope built and scope deferred** | M1–M8 as approved ([17](../17_MILESTONE_ROADMAP.md)). The completeness audit ([FINAL_COMPLETENESS_AUDIT](../FINAL_COMPLETENESS_AUDIT.md)) has no MISSING or BROKEN row. Deferred by approved decision, not silently: Arabic copy (V1.1, ADR-0008), Shopify and native apps (V2), the Analytics screen (merged into Overview, DR-055). Blocked on the owner or a host: hosting, scheduled backups, image scan, counsel review, human screen-reader test |
| **Automated test evidence (counts/skips)** | See §1 |
| **Manual UI/accessibility checks** | AI review of the 12 SS captures and 10 surfaces × 6 widths on the running demo: 7 findings, all fixed (one by design). Manual screen-reader pass: **NOT RUN** (A-05). Usability sessions: **NOT RUN** ([study](../usability/USABILITY_STUDY.md)) |
| **Performance fixture + repeated scores** | {{PERF}} |
| **Dependency/image/secret/security scan results** | `security:audit`: no unreviewed high or critical advisory, production install clean. Dependency review: 52 direct dependencies pinned and reviewed. Secret scan: clean. SBOM: CycloneDX, [sbom-production.cdx.json](sbom-production.cdx.json). **Container image scan: NOT RUN** (Trivy and base-image downloads await the owner, D-4b). Security review by an independent person: **NOT RUN** |
| **Provider live vs mock integration status** | WooCommerce: verified against a real local store (WordPress 7.1.4, WooCommerce 11.3.0) in M6 and M7 (INT-WOO-V01); {{WOO}}. Never against a merchant's live store. Carrier: **simulated** (CSV status import and a fictional courier); Bosta is an adapter target only. Email: development file sink and demo log sink; no provider chosen (DR-018) |
| **Local vs hosted deployment validation** | Local only: the built app (`npm run build`) served by `demo:start` and by the E2E web server; the production container (`docker compose --profile app`) has **not been run or scanned** (it needs the base-image and Trivy downloads, D-4b). **No hosted deployment** (no HTTPS, proxy or cookie settings verified on a host) |
| **Backup/isolated restore and rollback drill** | Encrypted backup → restore drill into a new `*_restore_drill` database → table-by-table comparison: PASS with 0 differences (M7, twice; M8 Journey E). M8 also started the built app on the restored copy and confirmed the pre-backup change. Rollback rehearsal on a host: **NOT RUN** |
| **Known bugs, security risks and data handling gaps** | No known open P0 or P1 defect. Open: no independent security or COD review (HB-1, HB-2); no counsel review of privacy and retention (HB-8); HB-9 replay is needed only for a database with pre-M5 refund decisions; image not scanned; per-process rate budgets on a multi-instance host ([11 §2](../11_DEPLOYMENT.md)) |
| **Quality score /100** | **76 / 100, self-assessed** (§2). Below the 85 target. A score never overrides a blocker |
| **PORTFOLIO_READY** | {{PORTFOLIO}} |
| **DEMO_READY** | {{DEMO_READY}} |
| **PRODUCTION_READY** | **NO.** No hosted staging, monitoring, incident or support process, counsel review, independent security review, real provider verification or pilot |
| **Hard blockers and resolution owner** | HB-1, HB-2: independent reviews (owner to commission). HB-3: manual walkthrough (a person). HB-5, HB-6 hosted parts, HB-7 real store: need hosting (DR-018, owner). HB-8: counsel (owner). [13 §1](../13_RELEASE_CHECKLIST.md) |
| **Owner sign-off / pending approvals** | **Pending.** Push `fix/route-focus-test-race` and `feature/m8-completion`, open PRs, CI on the candidate, then merge. See the [final acceptance report](../FINAL_ACCEPTANCE_REPORT.md) §6 |

## 1. Automated test evidence

{{GATES}}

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
