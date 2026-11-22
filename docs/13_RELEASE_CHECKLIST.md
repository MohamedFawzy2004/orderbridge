# 13 — Release Checklist and No-Go Gates

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08). **Assessed for the M8 candidate on 2026-11-22** (§2 ticks and §3 verdicts below; evidence in the [M8 report](milestones/M8_REPORT.md) and the [Release Quality Passport](release/RELEASE_QUALITY_PASSPORT.md)). The assessor is the AI agent, not an independent reviewer |
| Date | 2026-11-08 (baseline), 2026-11-22 (M8 assessment) |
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

- [ ] Clean checkout reproduces build; lockfiles and migrations committed
- [ ] Full API suite on real PostgreSQL incl. permission matrix (T-033) passed
- [ ] Web/component tests and E2E (Chromium, Firefox, WebKit) passed incl. negative UX
- [ ] Financial invariants tested; unknown cases held as NEEDS_REVIEW
- [ ] Webhook, auth and replay tests passed
- [ ] Threat model delta reviewed; dependency, secret and image scans reviewed
- [ ] No secrets or real customer data in repo, demo, logs or screenshots
- [ ] Mobile and desktop measured on exact candidate SHA (T-057, T-073)
- [ ] Backup → isolated restore drill passed (T-074)
- [ ] Hosted HTTPS, proxy, cookies and session settings verified (if deployment intended)
- [ ] Monitoring, alerts, error handling and rollback documented and tested
- [ ] Screenshots captured from the running app with fictional data; limitations accurate
- [ ] Pilot user sessions, consent and feedback recorded honestly (NOT RUN if missing)
- [ ] Owner approvals recorded for release and PR

## 3. Verdicts

| Verdict | Conditions (from reference/07) | Current |
|---|---|---|
| `PORTFOLIO_READY` | Credible source, verified local screenshots/tests, honest case study, no secret leaks | NO (no code) |
| `DEMO_READY` | Isolated demo, abuse guards, HTTPS, no real side effects, live smoke, health alert test, rollback | NO |
| `PRODUCTION_READY` | Hosted staging, backup/restore, legal/privacy, external integration verification, security, pilot, monitoring, incident and support | NO |
