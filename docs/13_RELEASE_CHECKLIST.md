# 13 — Release Checklist and No-Go Gates

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08). **Assessed for the M8 candidate on 2026-11-22** (§2 ticks and §3 verdicts below; evidence in the [M8 report](milestones/M8_REPORT.md) and the [Release Quality Passport](release/RELEASE_QUALITY_PASSPORT.md)). Final signature candidate assessed on 2026-11-24 (§4). The assessor is the AI agent, not an independent reviewer |
| Date | 2026-11-08 (baseline), 2026-11-22 (M8 assessment), 2026-11-24 (final signature) |
| Source | [reference/07](reference/07_QUALITY_SCORECARD_AND_RELEASE_GATES.md) (hard blockers, release checklist), [19_QUALITY_RUBRIC.md](19_QUALITY_RUBRIC.md) |

## 1. Hard blockers — automatic NO-GO for real customer data

| # | Blocker | Evidence required to clear | Status |
|---|---|---|---|
| HB-1 | Critical/high exploitable security issue, cross-tenant disclosure, unauthorized admin operation | Security suite green (T-033…T-044, T-022, T-026, T-031), independent review report | OPEN — M7: suites green, BOLA sweep added; fresh-context agent security review run (not independent; 3 should-fix fixed with tests, [M7_REPORT §7.2](milestones/M7_REPORT.md)). M8: suites green again on the candidate, demo restrictions tested (T-072). Independent review NOT RUN |
| HB-2 | Financial integrity problem (wrong arithmetic, duplicate settlement, wrong reconciliation status, non-auditable approval/reversal) | T-001…T-020 green on real PostgreSQL; independent COD review | OPEN — T-001…T-020 green on the M8 candidate (T-020 property tests now on a declared dependency, R-068); agent COD review (M7, not independent) found 2 defects, both fixed with tests; independent review NOT RUN |
| HB-3 | Core journey broken (order ingest, exception resolution, returns decision, COD matching), misleading success, silent data loss | E2E journeys green; manual walkthrough | OPEN — M8: journeys A–E automated on the built app (A, B, D in the main suite on three engines; C via INT-WOO-V01 and the failed-job console tests; E on the demo). One broken journey found and fixed (R-069, Report a problem). Manual walkthrough by a person NOT RUN |
| HB-4 | Failed essential CI tests or disabled auth/negative authorization suites | CI run on candidate SHA | **CLEARED for the merged code** — main `4fe134a` run 44914755258 green, both jobs (after the GHSA-7589 fix, PR #10; [M7_REPORT §10](milestones/M7_REPORT.md)). The M8 candidate passes the same gates locally; **CI on it is NOT RUN** until the owner approves the push |
| HB-5 | No isolated restore drill, missing recovery secrets, undocumented RPO/RTO | T-074 evidence; [11 §6](11_DEPLOYMENT.md#6-backup-and-restore) | **CLEARED for a local fictional demo** (M7: two isolated drills, 0 differences; M8 Journey E: drill into a new database, then the built app served from it with the pre-backup change visible); OPEN for hosting (no schedule, off-site copy or key escrow) |
| HB-6 | Production credentials/PII in repo, demo, logs or unsafe service | Secret scan + log review + demo scan | **CLEARED for a local fictional demo** (M7: scan clean, R-058 fixed, fictional captures); hosted log review pending |
| HB-7 | Unverified provider auth/webhook signature or network config deployed as secure | INT-WOO-V01 + Template E sign-off | **CLEARED for the local store** (INT-WOO-V01 re-run in M7); OPEN for a real store (R-038) and Template E owner sign-off |
| HB-8 | No legal/privacy review for real customer environment; no retention and incident process | Counsel memo (DR-014), retention approved (DR-021), incident runbook | OPEN — counsel review not done; retention built and incident runbook written (M7) |
| HB-9 | Refund decisions recorded before the COD consumer existed have no adjustment proposal (R-033) | `npm run worker:replay -w apps/api -- cod.refund_proposals` run once on the pilot database, output kept (M7 slice 6) | OPEN for any database with pre-M5 data; not applicable to a fresh one |

## 2. Release checklist (per candidate)

- [x] Clean checkout reproduces build; lockfiles and migrations committed — lockfile and 16 migrations committed; clean clone `npm ci` and strict audit in M8 (it found R-068, fixed in `8744a4e`); M7 clean-clone build byte-identical. CI (clean checkout) green on `main` `975971e` ([run 45056602967](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45056602967))
- [x] Full API suite on real PostgreSQL incl. permission matrix (T-033) passed — 328 passed, 0 failed, 1 skipped (opt-in `scale-m3` fixture, run in M7) on `5ee4907`
- [x] Web/component tests and E2E (Chromium, Firefox, WebKit) passed incl. negative UX — web 226/226 (`5ee4907`); E2E 38 / 38 / 32 passed, 0 failed on `9ed098e`; the WebKit return journey needed a 60 s test budget (F-M8-7, M8 report §8.4); keyboard-only journeys cannot run on WebKit
- [x] Financial invariants tested; unknown cases held as NEEDS_REVIEW — T-001…T-020 in the integration suite on `2880481`; independent COD review NOT RUN (HB-2)
- [x] Webhook, auth and replay tests passed — integration suite on `2880481`; INT-WOO-V01 on a real local store (`f83a3c7`)
- [ ] Threat model delta reviewed; dependency, secret and image scans reviewed — delta (demo ↔ production) in the M8 report §4; secret scan, strict `security:audit`, dependency review and SBOM PASS; **image scan NOT RUN** (D-4b, owner)
- [x] No secrets or real customer data in repo, demo, logs or screenshots — secret scan clean; fictional seed only; demo password in git-ignored `.demo/demo.env`; hosted log review not applicable yet
- [x] Mobile and desktop measured on exact candidate SHA (T-057, T-073) — six widths, zoom and RTL captured on `6defe1d`; A-08 timing on `a06923d` (code of `1b70e31`, p95 661 ms). The closing change touched only loading states; the captures were not retaken
- [x] Backup → isolated restore drill passed (T-074) — Journey E on `0b97fa4`: 0 differences, app served from the copy
- [ ] Hosted HTTPS, proxy, cookies and session settings verified (if deployment intended) — NOT RUN: no host chosen (DR-018)
- [ ] Monitoring, alerts, error handling and rollback documented and tested — documented ([11](11_DEPLOYMENT.md)); local rollback and restore tested; hosted alert test NOT RUN
- [x] Screenshots captured from the running app with fictional data; limitations accurate — `6defe1d`, clean tree, Chromium 156.0.8078.4
- [ ] Pilot user sessions, consent and feedback recorded honestly (NOT RUN if missing) — **NOT RUN** ([usability study](usability/USABILITY_STUDY.md))
- [x] Owner approvals recorded for release and PR — push and PRs, push of the closing commits and both merges approved and done ([PR #11](https://github.com/MohamedFawzy2004/orderbridge/pull/11) → `e58d1c6`, [PR #12](https://github.com/MohamedFawzy2004/orderbridge/pull/12) → `975971e`). Release sign-off still waits on the [owner acceptance checklist](OWNER_ACCEPTANCE_CHECKLIST.md) (HB-3)

## 3. Verdicts

| Verdict | Conditions (from reference/07) | Current |
|---|---|---|
| `PORTFOLIO_READY` | Credible source, verified local screenshots/tests, honest case study, no secret leaks | **YES** — real screenshots with commit and browser, reproducible local setup, honest case study, secret scan clean |
| `LOCAL_DEMO_READY` | Isolated demo, abuse guards, no real side effects, reproducible reset | **YES** — isolated `*_demo` database, 21 routes refused server-side, no outbound mail or storefront calls, reset tested (T-072) |
| `PUBLIC_DEMO_READY` | Reference/07 DEMO_READY: the above plus HTTPS, live smoke, health alert test, rollback | **NO** — no host, HTTPS, live smoke or alert test (DR-018) |
| `PRODUCTION_READY` | Hosted staging, backup/restore, legal/privacy, external integration verification, security, pilot, monitoring, incident and support | **NO** — HB-1, HB-2, HB-3, HB-8 open; no hosting, counsel review, pilot or independent review |

## 4. Final signature candidate (2026-11-24)

Candidate: `feature/final-signature-release` (local, not merged), a UI-only phase on top of `main` `ecfd425` plus one additive read filter. Evidence: [FINAL_SIGNATURE_REPORT](milestones/FINAL_SIGNATURE_REPORT.md). Only the items this phase touches were re-run; everything else in §2 stands as assessed for M8.

| §2 item | Final signature result |
|---|---|
| Full API suite on real PostgreSQL | 335 passed, 0 failed, 1 skipped (opt-in `scale-m3`), including the governorate filter's validation, permission and cross-tenant tests |
| Web/component tests and E2E | Web 305/305; Chromium E2E 38 passed, 8 opt-in skipped. **Firefox and WebKit NOT RUN** this phase |
| Financial invariants | Unchanged code; the COD integration tests pass inside the 335 |
| Dependency, secret and image scans | Strict `security:audit` and secret scan PASS; no dependency added; image scan still NOT RUN |
| No secrets or real data | Secret scan clean; demo data expanded with fictional records only |
| Mobile and desktop measured | Six widths, RTL and 400 % zoom captured on `3bc543d` (clean tree), 0 axe and 0 overflow findings; A-08 Action Center p95 564 ms unthrottled, 2,862 ms throttled (higher than M8's 1,870 ms, cause not established) |
| Backup → isolated restore drill | Journey E passed on the larger demo data |
| Screenshots | [final-signature-screenshots](milestones/final-signature-screenshots/), Chromium 156.0.8078.4 |
| Owner approvals | Screenshots **accepted** by the owner (2026-11-24). Push and PR still **pending**, each a separate approval |

| Verdict | Final signature candidate |
|---|---|
| `FUNCTIONALLY_COMPLETE` | **YES** for the authorized scope M1–M8 |
| `SIGNATURE_UI_COMPLETE` | **YES**: implemented, verified, screenshots accepted by the owner (2026-11-24) |
| `PORTFOLIO_READY` | **YES** on the branch; on `main` once merged |
| `LOCAL_DEMO_READY` | **YES** |
| `PUBLIC_DEMO_READY` | **NO** (unchanged, §3) |
| `PRODUCTION_READY` | **NO** (unchanged, §3) |

## 5. Final closure candidate (2026-11-25)

Candidate: `feature/final-signature-release`, PR #15 head `c2c2619` (CI run 45558517267 success), merged to `main` as `cd2d45d` (main CI [run 45559791013](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45559791013) success) and released as [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio). Evidence: [FINAL_CLOSURE_REPORT](milestones/FINAL_CLOSURE_REPORT.md). Polish, demo-seed chronology, a focus fix and a build setting for fonts; no workflow, money, permission or API change.

| §2 item | Final closure result |
|---|---|
| Full API suite on real PostgreSQL | 335 passed, 0 failed, 1 skipped (opt-in `scale-m3`) |
| Web/component tests and E2E (Chromium, Firefox, WebKit) | Unit 658/658 (web 307). E2E 38 / 38 / 32 passed; skips 8 / 8 / 14 (opt-in specs; WebKit cannot run the keyboard-only journeys). Firefox failed once before the fix (F-FC-1, F-FC-2) |
| Financial invariants | Unchanged code; T-001…T-020 pass in the integration suite |
| Dependency, secret and image scans | Strict `security:audit`, secret scan and dependency review PASS; no dependency added; image scan still NOT RUN |
| Mobile and desktop measured | 128 captures on `c2d313f` (clean tree): six widths, 1440×900 and 1920×1080 viewports, RTL, 400 % zoom; 0 axe and 0 overflow findings. A-08 Action Center p95 634 ms; back-to-back comparison shows no regression against M8 |
| Backup → isolated restore drill | Journey E passed |
| Screenshots | [final-closure-screenshots](milestones/final-closure-screenshots/README.md), Chromium 156.0.8078.4 |
| Owner approvals | Final visual design approved and release operations authorized by the owner (2026-11-25). PR #15 merged, PR #13 closed unmerged, `v1.0.0-portfolio` published as a pre-release. Hands-on acceptance checklist and NVDA pass **NOT RUN** |

| Verdict | Final closure candidate |
|---|---|
| `FUNCTIONALLY_COMPLETE` | **YES** for the authorized scope M1–M8 |
| `SIGNATURE_UI_COMPLETE` | **YES**: the owner approved the final visual design (2026-11-25); not a usability test |
| `PORTFOLIO_READY` | **YES**, on `main` |
| `LOCAL_DEMO_READY` | **YES** |
| `PUBLIC_DEMO_READY` | **NO** (unchanged, §3) |
| `PRODUCTION_READY` | **NO** (unchanged, §3) |
| `PORTFOLIO_RELEASE_PUBLISHED` | **YES**: [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio), pre-release |
