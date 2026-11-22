# OrderBridge — final acceptance report (M8)

| | |
|---|---|
| Date | 2026-11-22, Africa/Cairo |
| Candidate | `2880481` on `feature/m8-completion` (local, not pushed), plus the commit that adds this report. Application code last changed in `daeb3c9`; later commits change E2E specs, documentation and evidence only. Stacked on `fix/route-focus-test-race` `66829af`, base `main` `4fe134a` |
| Brief | "ORDERBRIDGE — FINAL PRODUCT COMPLETION AND ACCEPTANCE" (owner) |
| Author | Claude (AI coding agent). **Not an independent review.** Every claim below links to its evidence |
| Related | [FINAL_COMPLETENESS_AUDIT](FINAL_COMPLETENESS_AUDIT.md) · [M8 report](milestones/M8_REPORT.md) · [Release Quality Passport](release/RELEASE_QUALITY_PASSPORT.md) · [13 Release checklist](13_RELEASE_CHECKLIST.md) |

## 1. Decision in one paragraph

The approved MVP (M1–M8) is built. Every requirement, story, screen, database invariant and test case in scope is COMPLETE in the audit, apart from rows that only a person or a host can close. None is MISSING or BROKEN. The five journeys A–E run end to end in the built app. The browser runs during M8 found two real product defects, both fixed with tests: Report a problem always failed (R-069), and a layout shift lost a click on the status import (F-M8-3). The Action Center meets its 1 s target at volume by a narrow margin (p95 993 ms). OrderBridge is **functionally complete** and **portfolio-ready**. As a **demo**, it is ready to run **locally**, but not as a public hosted demo. It is **not production-ready**: there is no hosting, independent review, counsel review or pilot.

## 2. Verdicts

| Verdict | Result | Why |
|---|---|---|
| **FUNCTIONALLY_COMPLETE** | **YES** | Audit: 0 MISSING, 0 BROKEN in FR, US, SCR, DB and T. Journeys A–E pass in the browser (§3). Remaining PARTIAL and BLOCKED_EXTERNAL rows are evidence a person or host must give, not missing functions (audit §2) |
| **PORTFOLIO_READY** | **YES** | Reference/07 conditions: credible source; verified local screenshots and tests (real running app, commit and browser recorded); honest case study ([14](14_PORTFOLIO_CASE_STUDY.md)) stating the owner's and the AI's parts; no fabricated metrics; reproducible setup (clean-clone install checked); limitations labelled; secret scan clean |
| **DEMO_READY** | **NO for a public demo · YES for a local demo** | Reference/07 defines DEMO_READY as a *public* synthetic demo with HTTPS, live smoke, a health-alert test and rollback. None exists, because there is no host (DR-018, owner). Locally, the demo meets the safety conditions: isolated database, server-side restrictions, no outbound effects, reproducible reset, banner, T-072 and Journey E pass |
| **PRODUCTION_READY** | **NO** | Not hosted; no monitoring, alerting or incident drill; no independent security or COD review (HB-1, HB-2); no counsel review (HB-8); no real carrier or live store verification; no pilot; container image not scanned |

## 3. Journeys A–E in the running app

| Journey | Test | Where it runs | Result on the candidate |
|---|---|---|---|
| **A** Order → shipment → carrier events → exception → resolution → delivery → COD | `e2e/journey-m7.e2e.ts`, `e2e/action-center.e2e.ts` (status import raises the issue; keyboard resolve), `e2e/cod.e2e.ts` (statement → strict match → SoD → finalize) | Built app, Chromium, Firefox, WebKit | **PASS** on Chromium, Firefox and WebKit (`daeb3c9`) |
| **B** Order → return → inspection → refund/exchange decision → COD adjustment | `e2e/returns.e2e.ts`, `e2e/journey-m7.e2e.ts` (return after settlement → draft COD adjustment) | Built app, three engines | **PASS** on Chromium, Firefox and WebKit (`daeb3c9`) |
| **C** WooCommerce → webhook → order sync → backfill → failed-job recovery | INT-WOO-V01 `e2e/woocommerce-local.e2e.ts` on a real local WooCommerce 11.3.0 store (signed webhooks, status mapping, backfill of a missed order, auto-disable); failed-job retry and discard: `m6-jobs.int.test.ts` (API, real PostgreSQL) and `integrations.test.tsx` (web) | Local store; API; web unit | **PASS**: INT-WOO-V01 on the real local store, 1 test, 2.2 min (`f83a3c7`); failed-job retry and discard in the integration suite (`2880481`) and web unit tests |
| **D** Invitation → role assignment → authorized operation → audit history | `e2e/journey-access.e2e.ts` (new in M8): viewer refused in the UI and by the API, role changed, issue raised, owner-only action still refused, audit rows with the right actors | Built app, three engines | **PASS** on Chromium, Firefox and WebKit (`daeb3c9`) |
| **E** Backup → isolated restore → data verification → recovered application | `e2e/demo/recovery.demo.ts` (new in M8): encrypted backup, restore drill into a new `*_restore_drill` database (0 differences), built app started on the copy, a pre-backup note visible, order count equal; the copy is dropped | Built demo, Chromium | **PASS** (`0b97fa4`): restore drill 0 differences, app served from the copy |

Also covered in the same runs:
- **Negative authorization and tenant isolation:** T-033 matrix over every route, T-034 cross-tenant sweep (integration).
- **Concurrency and idempotency:** concurrent approvals, allocations, imports, return quantities and Action Center commands (integration).
- **Financial invariants:** T-001…T-020, including fast-check properties.
- **Wrong, duplicate and out-of-order events:** T-021…T-032.
- **Demo restrictions and reset:** T-072.
- **Responsive, accessible UI:** T-057 widths and zoom, axe, keyboard, reduced motion, RTL smoke.
- **Error and empty states:** unit and E2E.

Counts are in [M8 report §3](milestones/M8_REPORT.md#3-gates-on-the-final-candidate).

## 4. What M8 changed

- **A-01 demo mode** (P0, was MISSING): built, with server restrictions, a startup guard, no outbound effects, a fictional seed through the real API, `demo:reset`, `demo:start`, and the T-072 E2E test.
- **Defects found by the M8 runs and screenshot review, all fixed with tests:**
  - R-069 (P1) Report a problem.
  - Status-import layout shift (P2).
  - Missing storefront-conflict banner (P2).
  - Backdrop not dimming the drawer.
  - Shipments cards scrolling at 400 % zoom.
  - Items table cut off at 1024 px.
  - Two copy errors.
  - Zero-minute KPIs in the seed.
  - Stale COD copy on returns.
  - Undeclared fast-check dependency (R-068).
- **Evidence:**
  - SS-01…SS-12 and the ten main surfaces captured from the running demo.
  - Journey D and E tests.
  - Browser timing at volume (A-08).
  - SBOM; untagged tests tagged.
- **Documents:**
  - Completed case study, demo guide with walkthrough and video storyboard.
  - Usability study (NOT RUN, records empty).
  - Diagrams index with a security-pipeline and a journey diagram.
  - Release Quality Passport; updated audit, checklist, risks and traceability.

## 5. Not done, and why

| Item | Status | Why, and who can close it |
|---|---|---|
| Manual screen-reader pass (A-05, NFR-005) | NOT RUN | Needs a person using NVDA or VoiceOver. An AI cannot give this evidence |
| Usability sessions (Template F) | NOT RUN | Needs consenting participants ([study](usability/USABILITY_STUDY.md)) |
| Independent security and COD reviews (HB-1, HB-2) | NOT RUN | Need a reviewer other than the builder; the owner decides |
| Counsel review (HB-8, DR-014) | NOT RUN | Owner; required before any real data |
| Container run and image scan (A-12, SEC-026) | BLOCKED_EXTERNAL | Needs the D-4b downloads; owner answered "not yet" |
| Hosting, scheduled backups, alerts, HTTPS (DR-018, A-13, A-17) | BLOCKED_EXTERNAL | Owner decision; would also enable DEMO_READY |
| CI on Firefox and WebKit (A-10) | PROPOSED | Owner decision (more Actions minutes) |
| CI on this candidate | NOT RUN | Needs the push |
| Two P3 layout items (F-M8-5 blank content area for a moment after sign-in, F-M8-6 import form shift) | OPEN | Low impact; proposed as a follow-up ([M8 report §5](milestones/M8_REPORT.md#5-deviations-failures-and-blockers)) |
| Action Center 600 ms aspirational target | NOT MET | p95 993 ms meets the 1 s baseline only; leads in the M8 report §3.2 |
| Arabic copy | Deferred by decision | V1.1 (ADR-0008), not silently |

No approved MVP function was moved to V1.1 in M8.

## 6. Owner approvals requested (one batch)

1. Push `fix/route-focus-test-race` and `feature/m8-completion`, and open their pull requests (A-04). CI then runs on the candidate.
2. After CI is green: approval to merge (first the route-focus fix, then M8). After the merge, CI is checked on the resulting `main` SHA.
3. Optional, each separately:
   - D-4b downloads for the container scan (A-12).
   - Firefox and WebKit in CI (A-10).
   - Confirm or change the demo restrictions (DR-058).
   - Hosting choice (DR-018).
   - Arranging a screen-reader tester (A-05) and counsel (DR-014).
