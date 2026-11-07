# OrderBridge Quality Scorecard, Definition of Done and Release Gates

**Purpose:** auditable 0–100 engineering score **after implementation**, not a promise. Target **>=85**, stretch **>=89**. Score only claims verified by inspected code, reproducible tests and real UX evidence. A weighted sum never overrides a release blocker. This rubric can be used at M0 (planned), M1–M8 (provisional partial) and final (assessed).

## Scoring dimensions and evidence

| Category | Max | Full-credit evidence | Common penalties |
|---|---:|---|---|
| Functional & workflow completeness | 20 | All approved MVP journeys with end-to-end evidence; expected error/empty/permission states; consistent state machines and accurate analytics | Stubbed flows, disconnected screens, missing negative states, untestable acceptance criteria |
| Backend & database integrity | 15 | Correct transactions, FK/check/unique scoped constraints, monotonic legal state transitions, deadlock/race tests, query pagination and precise money | float math, missing constraints, lost updates, unbounded queries, hidden multi-tenant leaks |
| Integrations & sync reliability | 15 | Authentic webhook verification, durable inbox/outbox, dedup/out-of-order/backfill, retry/DLQ, controlled live WooCommerce test, status dashboard | mock-only presented as live, lost events, no reconciliation, unbounded retries |
| Security & privacy | 15 | Threat model updated, negative role×endpoint tests, sessions/CSRF, webhook/CSV/security scans, tenant isolation, secrets handling, retention | missing auth, exposed credentials, logging PII, unreviewed scanners or unsafe defaults |
| UI/UX & accessibility | 15 | Coherent design system, dense but readable operations tables, mobile/RTL/keyboard, error/offline/empty states, axe + manual screen-reader pass, pilot feedback | generic UI, no accessible workflow, poor responsive, no user-test evidence |
| QA & performance | 10 | CI repeatability, API real-DB integration, E2E Chromium/Firefox/WebKit when feasible, load+Lighthouse baseline, measured goals and regression checks | flaky/removed tests, fabricated numbers, unreproducible benchmark, unbounded waits |
| DevOps & operational recovery | 5 | Reproducible local/staging, health/logs/alerts, secrets separation, migration and isolated backup restore drill, safe deploy/rollback | no restore, staging-only unknowns, unverified proxy, missing logs |
| Documentation & portfolio | 5 | PRD/ADRs/API/ERD/traceability, clear README, real screenshots/demo with fictional data, honest limitations and attribution | false production claim, stale docs, misleading demo or source evidence |
| **Total** | **100** | | |

### Suggested subscore anchors (each category)

- **0–29% of category:** incomplete or deceptive, major missing flow/evidence.
- **30–59%:** partial, inconsistent, only basic happy paths.
- **60–79%:** functional on main paths with meaningful gaps and missing reliability validation.
- **80–89%:** strong verified execution, limited noncritical improvements remaining.
- **90–100%:** comprehensive independent evidence within explicitly defined scope, realistic edge cases and operational drills; not mathematically «perfect».

**Never award maximum without describing scope boundaries.** Full marks in a narrow verified area do not prove broad security or enterprise certification.

## Hard blockers / automatic NO-GO

Regardless of numeric score, block **real customer production** if any of these apply:

1. Critical/high exploitable security issue with reachable attack path, confirmed cross-tenant data disclosure, unauthorized admin operation.
2. Financial integrity problem: wrong currency arithmetic, duplicate payout/settlement, incorrect reconciliation status, non-auditable approval/reversal.
3. Core journey broken: order ingest, exception resolution, returns decision, COD matching; misleading success toast or silent data loss.
4. Failed essential CI tests, authentication or negative authorization suites; missing/disabled tests without approved exception.
5. No real backup **restore** drill into an isolated target, missing recovery secrets, undocumented RPO/RTO for customer deployment.
6. Production credentials/PII in repository, demo, logs or unsafe cloud service.
7. Unverified provider auth/webhook signature or network/proxy configuration deployed as if secure.
8. No legal/privacy review appropriate to real customer environment; no retention and incident process.

**For public fictional demo:** some production-only requirements may be deferred with documented mitigations, but it still needs safe isolation, security basics, a successful deployed smoke test and no customer data.

## Independent readiness verdicts

| Verdict | What it means | Conditions |
|---|---|---|
| `PORTFOLIO_READY` | Credible source + verified local screenshots/tests and honest case study | No fabricated metrics; reproducible setup; clearly labeled limitations; no critical repo secret leaks |
| `DEMO_READY` | Public synthetic demo can be accessed safely | Isolated demo, abuse guards, HTTPS, no real side effects, live smoke, health alert test, rollback |
| `PRODUCTION_READY` | Suitable for an initial customer pilot under defined constraints | Real hosted staging, backup/restore, appropriate legal/privacy checks, external integration verification, authorization/security, user pilot, monitoring, incidents and support |

**Separate numerical portfolio assessment from production readiness.** A 90/100 portfolio can still be NOT_READY_FOR_CUSTOMER_DATA.

## Definition of DONE for any feature

A feature is **DONE** only when all these apply:

- Requirement ID and acceptance criteria agreed; business state and error semantics documented.
- Frontend and/or API observable result works as described, with loading/empty/validation/permission/error messages.
- Backend authorization and tenant scoping enforced where relevant.
- Database persistent state, constraints and transaction behavior are correct under retries/concurrency where relevant.
- Successful path + meaningful failure cases tested (unit, real DB, API, E2E as appropriate).
- Relevant lint, types, tests and build run on the exact reviewed revision.
- Docs/schema/API contracts and traceability updated; evidence captured without secrets.
- No known unresolved P0/P1 defect; deferred issues explicitly listed with reason and owner.

**Status definitions:**
- `PLANNED`: approved but not coded.
- `IMPLEMENTED`: code written, no verifiable end-to-end proof yet.
- `TESTED`: relevant automated tests passed with exact log/commit.
- `DONE`: above definition satisfied plus owner-accepted milestone.
- `PARTIAL`: portion works; missing accepted criteria.
- `BLOCKED`: cannot proceed because prerequisite/approval/provider unavailable.
- `FAILED`: evidence demonstrates expected behavior not achieved.
- `NOT RUN`: not executed, even if test script exists.
- `DEFERRED`: explicitly removed from current scope with decision link.

## Baseline test matrix

| Category | Expected example tests | Evidence |
|---|---|---|
| Roles/tenancy | 5 roles × all protected routes + known cross-tenant resource IDs, mass assignment, stale memberships | API test report + inventory completeness check |
| Login/session | invalid login, timing/rate bounds, CSRF, logout revocation, idle/absolute expiry, refresh after revoke | API+E2E + local staging security checks |
| CSV import | BOM, non-UTF8, missing required fields, 5k rows, duplicate ID, formula injection, overlong field, huge file, invalid numeric | Parser+DB+E2E; no unexpected partial commit |
| Shipment events | duplicate, missing ID, out-of-order, conflicting same timestamp, unknown status, burst, carrier outage, re-sync | Inbox/worker DB tests + fixtures + explicit provider-sandbox proof |
| Exception workflow | duplicate rule trigger, assignment race, SLA timezones, reopen, resolution without evidence, closed shipment | Domain transaction tests + browser journey |
| Returns | partial quantities, double approval, rejected return, return after refund decision, item inspection, forbidden roles | Real DB concurrency + browser |
| COD | missing fee, non-EGP, split payout, overpayment, negative adjustment, return reversal, duplicate statement, correction after close | Financial ledger invariant/property-style tests + independent review |
| Accessibility | keyboard/focus/announcement, 360px/400% zoom, reduced motion, contrast, RTL, screen reader | Browser test, manual checklist and screenshots |
| Performance | 5k orders, 3k shipments, large query; API p95; 3+ Lighthouse runs mobile/desktop; pool saturation | machine/version/data/env report |
| Operations | migration empty+upgrade, worker restart, backup→isolated restore, failed deployment rollback, alerts | logs with timestamps and sanitized checksums |

## Suggested measurable targets (baseline hypotheses, not claims)

- **API:** p95 list/search under 500 ms with 5k orders and 3k shipments on a stated local reference machine. Compute p95 only after warm-up; report query/pool latency separately.
- **UI:** mobile Lighthouse Performance >=90 on dashboard/login in controlled repeated lab runs; no negative accessibility/test regression; desktop layout CLS <=0.1. Note mobile Lighthouse is simulated and may differ in real usage.
- **Reliability:** repeated webhook/sync actions cause **zero duplicate business effects** in 100+ documented replay/race trials on test DB; target is bounded by scenario, not a universal guarantee.
- **A11y:** automated axe WCAG2.2AA applicable checks pass; manual keyboard+screen-reader sample done; no claim of full conformance just from axe.
- **CICD:** required checks green on merge commit; test flakiness tracked; no silent skip.
- **Disaster recovery:** 1 isolated restore drill per release candidate; record table count, selected row totals, attached file integrity if present and secrets needed.
- **Actual provider:** at least one controlled WooCommerce store tested, with provider environment and permissions noted. Carrier adapter with fixtures is correctly marked SIMULATED if real provider access absent.

## Score record template

```text
Assessment date:
Git SHA:
Commit branch:
Environment and machine:
Assessor and independence:
Scope:
Functional ____ / 20    Evidence:
Backend+DB ____ / 15    Evidence:
Integrations ____ / 15  Evidence:
Security ____ / 15      Evidence:
UI/UX ____ / 15         Evidence:
QA+Performance ____ / 10 Evidence:
Ops ____ / 5            Evidence:
Docs ____ / 5           Evidence:
TOTAL ____ / 100
Unverified claims:
Known bugs by severity:
CI status:
Blockers:
PORTFOLIO_READY? YES/NO
DEMO_READY? YES/NO
PRODUCTION_READY? YES/NO
Decision/owner/date:
```

## Release checklist

- [ ] Source code, lockfiles and migrations reproducible from clean checkout
- [ ] Full API test suite on real PostgreSQL and permission matrix passed
- [ ] Web tests/E2E passed on selected browser matrix, including negative UX
- [ ] Financial invariants tested, unknown cases held for review
- [ ] Critical webhook/auth/replay tests passed
- [ ] Privacy, threat model, security dependencies/scans reviewed
- [ ] No secrets or real customer data in repo/demo/log/screenshots
- [ ] Mobile and desktop measured on exact candidate SHA
- [ ] Backup/isolated restore drill passed
- [ ] Hosted proxy/HTTPS/session/cookies verified if deployment intended
- [ ] Support/monitoring/error handling and rollback documented
- [ ] Screenshots from running app; limitations accurate
- [ ] Pilot users, consent/feedback and retest noted honestly (NOT RUN if missing)
- [ ] Release and PR owner approvals recorded
