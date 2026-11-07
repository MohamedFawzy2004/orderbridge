# OrderBridge — Claude Code execution prompts M1–M8

**Precondition:** M0 has been read, corrected, documented, accepted by the owner, and its decision register reflects that acceptance. Do NOT paste all eight prompts at once. Each prompt creates work for ONE milestone and stops. Do not infer that approval for M1 is approval for M2–M8.

## Universal prefix (prepend to each M1–M8 prompt)

```text
Read the project's CLAUDE.md, approved M0 documents, latest milestone report, risk register and requirement traceability matrix. Verify git status/branch, local modifications, toolchain, credentials requirements and test database safety. Work on the named milestone only; do not modify ClientFlow or another repo. Before implementation present a precise scope, assumptions, affected files/modules, SQL and API changes, threat-model delta, test plan and rollback plan. Use small vertical slices and meaningful tests; prefer official docs and current compatible versions. Never run destructive migrations, push/merge, deploy, install global tools, consume paid services or change credentials without explicit approval. Don't overwrite the user's work. After implementation run all feasible gates, identify anything NOT RUN, write docs/milestones/MN_REPORT.md with commands, exact counts, SHA, screenshots where relevant, traceability/risk updates, and STOP. No fake validations. If you encounter a blocker, isolate it, report, and do not bypass security/tests to get a green indicator.
```

## M1 — Foundation, identity, tenancy, design system, CI

```text
AUTHORIZED MILESTONE: M1 ONLY. Implement a genuine, deployable vertical slice from web login to Express API, server-side session store, workspace-scoped membership/permissions and PostgreSQL; not M2 order features.

Deliverables:
1. Monorepo with apps/web, apps/api, packages/contracts as approved; TS strict, ESLint/Prettier; reproducible clean npm install and lockfile.
2. Docker Compose dev/test PostgreSQL with distinct databases and restrictive credentials; Prisma schema/migrations and seed with fictional data only.
3. User/workspace/membership/session/invitation models where approved; least-privilege five-role policy, unique scoped IDs, migration checks, audit base tables.
4. Password hashing and secure server session cookies (HttpOnly, Secure in HTTPS, SameSite appropriate to CSRF model); CSRF/Origin and rate limiting. Login/logout/session expiry/revocation and protected page reload. No demo backdoor in real mode.
5. Typed API validation/error envelopes, request ID, safe structured logs, /health/live and /health/ready with non-sensitive output, runtime env validation.
6. React shell: app navigation, responsive layout, auth states, protected routes, accessible forms, semantic design tokens, empty/error/loading patterns. Define UX foundation in docs/design/DESIGN_SYSTEM.md, approved by owner before proliferating UI.
7. CI: lint, typecheck, format, security/dependency checks, API integration against real PostgreSQL, web unit tests, build and minimum Playwright smoke; separate PR checks.
8. README local setup, secrets template (no actual secrets), backup/restore plan, threat-model update, exact screenshot evidence.

Acceptance tests:
- Fresh checkout on a clean machine can install/build and start dev environment by documented commands.
- Valid owner signs in and signs out; expired/revoked session cannot access protected endpoint.
- All five roles have documented route matrix; negative tests fail on unauthorized access.
- Workspace A user cannot access known Workspace B ID for any protected M1 record or invite/session.
- Credential, CSRF, rate-limit and bad payload errors are safe and observable.
- Keyboard-only login, focus and 360px layout are usable.
- Migration from empty DB works; restore procedure documented as NOT RUN if not tested.

STOP after M1 report. Obtain owner approval before M2.
```

## M2 — Orders, manual and CSV ingestion

```text
AUTHORIZED MILESTONE: M2 ONLY. Build COMPLETE manual + CSV order ingestion and a useful orders workspace. Do not build M3 shipment automation, COD settlements or WooCommerce yet.

Deliverables:
1. Orders/order_items/customers/import batches/external source mapping schema with tenant-scoped unique constraints and exact quantity/money rules.
2. Manual create/update flow per authorized roles; precise lifecycle transitions and immutable order history; no accidental duplicate on retry.
3. CSV import: template, encoding/BOM, permitted columns, configurable mapping, validation preview, row-level error report, duplicate policy, dry-run and explicit confirmation; size/row/time limits; cancellation strategy and repeat import behavior.
4. Spreadsheet formula injection-safe CSV exports. Strict file type/size validation; never execute upload content.
5. Orders list with server-side search, stable pagination, filtering, sorting and total info; detail page with timeline and sensitive data masking.
6. Domain/API/service/DB/UI tests incl concurrency, duplicate import, invalid schema, partial failures, unauthorized writes, XSS and cross-tenant IDOR.

Acceptance:
- Fictional 5k orders across two workspaces can be listed, searched and paged with stable ordering and no cross-tenant leakage.
- Re-import same content has documented deterministic effect (no double order/payment).
- CSV fails with clear preview/errors before any commit; mixed-validity behavior matches documented all-or-nothing/partial policy.
- User can complete create → list → edit permissible field → view history in a real browser.
- Phone/tablet responsive, keyboard accessible, RTL-safe data table patterns.

STOP after M2 report and owner review.
```

## M3 — Shipment events, exceptions, action center

```text
AUTHORIZED MILESTONE: M3 ONLY. Implement provider-independent shipment tracking, robust event semantics and complete exception-resolution workflow. External carrier credential integration is not part of this milestone.

Deliverables:
1. Shipment, delivery attempt, normalized event and provider identity mapping schema; event source/received/provider timestamps, integrity and audit metadata.
2. Manual/CSV event ingestion with deduplication and legal shipment transition policy; no invalid retrograde state on out-of-order events.
3. Exception rules (delayed, failed delivery, unreachable, address issue, unknown/ambiguous) with clear event triggers, precedence and false-positive avoidance. Do not create duplicates for same open incident.
4. Exception: OPEN → ASSIGNED/IN_PROGRESS → WAITING_EXTERNAL → RESOLVED → REOPENED/CLOSED as approved; each action checks role, expected record version, server timestamp, reason and audit.
5. Action Center: priority/SLA/owner/search/filters/bulk-safe selection, accessible queue, detail, assignment, comments and resolution evidence.
6. Durable notification/outbox skeleton and scheduled reevaluation with safe retries.

Acceptance:
- A delayed shipment triggers one actionable issue; duplicate event does not duplicate issue.
- Out-of-order later event does not corrupt business status; raw event remains visible/auditable.
- Concurrent assignment or resolution cannot silently overwrite the other staff action.
- Support cannot access other tenant; viewer cannot mutate; manager can assign/escalate per matrix.
- Unavailable carrier source is shown as UNKNOWN/STALE, not falsely DELIVERED.
- E2E from event ingest → Action Center → resolution → audit passes.

STOP after M3 report.
```

## M4 — Returns and exchanges

```text
AUTHORIZED MILESTONE: M4 ONLY. Implement policy-aware return/exchange management without real bank refunds or courier shipment booking.

Deliverables:
1. Returns/return_items/history and policy/config schema; reason taxonomy, quantities and per-order eligibility checks.
2. Request → REVIEW → APPROVED/REJECTED → IN_TRANSIT → RECEIVED → INSPECTED → RESOLUTION_RECORDED → CLOSED, with allowed cancel/reopen cases only when approved.
3. Partial returns on multi-item orders, concurrency-safe caps, inspection results and authorization for review/finance-sensitive decision.
4. Explicit refund DECISION, manual refund STATE, and exchange instruction. Never claim external money transferred. Preserve return and order status as separate lifecycles.
5. UI queue, detail timeline, reason/quantity checks, operational notes and accessibility.

Acceptance:
- Return cannot exceed remaining eligible quantity even under two concurrent requests.
- Repeated approval is idempotent or rejected predictably; audit shows who and when.
- Rejected return does not trigger shipment/finance effects.
- Refund recorded as decision only; no external transfer.
- All supported transitions plus invalid transitions tested against real PostgreSQL and UI.

STOP after M4 report.
```

## M5 — COD statement import and reconciliation (financial critical path)

```text
AUTHORIZED MILESTONE: M5 ONLY. Implement exact, auditable COD settlement matching, partial payouts and finance review. NEVER process bank payments or automated refunds.

Before code, explicitly approve a monetary model: currency, integer minor units, expected COD formula by carrier contract, fee bearer, discounts, adjustments, rounding, delivery vs collection status, return reversal, statement corrections and approval rules. If unknown, block MATCHED and flag NEEDS_REVIEW.

Deliverables:
1. Statement batches/lines, normalized identity fields, reconciliation runs, candidate matches, decisions, payout allocations/adjustments, immutable audit schema.
2. Validated CSV template and import preview with duplicates, missing values, negative numbers, mixed currencies, date/time ambiguities, inconsistent totals and row diagnostics.
3. Deterministic matching pipeline: exact carrier tracking ID + workspace/provider identity, strong fallback only with human review; split/partial payouts, multiple statements over time, reversed settlement, adjustments.
4. Distinct states UNMATCHED/NEEDS_REVIEW/MATCHED/PARTIALLY_PAID/SHORT_PAID/OVERPAID/REVERSED/FINALIZED as approved. Reconciliation amount and payment status are not synonyms.
5. Approval requires FINANCE role + optional dual approval threshold documented, transaction+idempotency and reason/audit; no editing finalized financial history, use correction records.
6. Matching UI with evidence, side-by-side order/shipment/statement, filters, batch status, discrepancy explanation and export; no false zero differences.

Acceptance:
- Reimport or retry does not double-count amounts; duplicates detected at correct statement source scope.
- Unknown fee/currency/tracking ID never auto-matches.
- Partial settlement sequence sums exactly without float rounding or double allocation.
- Underpayment/overpayment calculations and sign conventions verified with many real DB tests.
- Two finance users concurrent finalize cannot produce two financial effects.
- Support/Viewer cannot approve or view disallowed fields; cross-tenant forbidden.
- Every correction retains original historical record and reason.

STOP after M5 report and independent finance logic review recommendation.
```

## M6 — WooCommerce, webhooks, background sync, notifications

```text
AUTHORIZED MILESTONE: M6 ONLY. Integrate one controlled WooCommerce test store and production-minded sync lifecycle. Carrier-specific live integration is optional separate owner-approved scope; no false claims.

Deliverables:
1. WooCommerce connector with least-privilege credential storage, connection test, sync cursors, incremental/backfill reconciliation, mapping and explicit source-of-truth rules.
2. Authenticated incoming webhooks: signature check per official WooCommerce docs, raw-body validation, constant-time comparison, request size/timeout/rate controls, inbox persisted before acknowledgement, replay/deduplication and eventual processing.
3. Normalizer with legal order changes and conflict resolution, unknown event types safely ignored/quarantined, out-of-order event handling and idempotent DB transactions.
4. Durable Postgres jobs and transactional outbox: claim/lease/heartbeat, crash recovery, bounded exponential retry + jitter, dead-letter view, operator retry with audit, metrics.
5. UI integration setup/status/last sync/error/action, notifications, secrets redaction, disconnect/reconnect behavior and reconciliation reports.
6. Test double fixtures AND authorized test store verification separately identified. Update provider-doc version/date and logs redacted.

Acceptance:
- Test store creates/updates order; OrderBridge reflects through backfill/webhook without duplicate side effects.
- Replayed/invalid-signature webhook cannot create effects.
- Missing webhook reconciled by scheduled sync; out-of-order does not corrupt status.
- API rate limit / 429, outage, bad token, worker restart and timeout are handled without data loss.
- Connector cannot leak credentials/records across tenants.
- E2E journey on controlled store, if credentials are available; otherwise report LIVE INTEGRATION NOT RUN and do NOT mark M6 integration complete.

STOP after M6 report; explain separate eligibility of Portfolio/demo vs live integration.
```

## M7 — Independent security, QA, performance and recovery

```text
AUTHORIZED MILESTONE: M7 ONLY. Perform evidence-driven quality engineering; fix confirmed release blockers in small PRs, not a cosmetic rewrite.

Workstreams:
1. STRIDE, ASVS mapping, authentication/session tests, cross-tenant BOLA/IDOR matrix, CSV formula injection, webhook replay/SSRF, secret scanning, dependency audit/container scanning.
2. Financial, returns and webhook state-machine audits: race tests, SQL constraints, rollback, repeated jobs, kill worker mid-transaction, out-of-order updates, mismatched money.
3. Browser QA: 360/390/768/1024/1440/1920px, zoom, keyboard-only, screen reader sample, axe, contrast, i18n/RTL, real error/slow/offline states, CSS overflow and motion preferences.
4. Performance baselines on realistic data: 5k+ orders, 3k+ shipments, 2 tenants, p50/p95 API latency, dashboard Lighthouse mobile/desktop repeated, memory usage, query plans and indexing; disclose machine and variance.
5. Operational security: production-like staging local, HTTPS secure cookies, CSP, CSRF, proxy correctness, rate limiting, test non-superuser DB, migration rehearsal and backup → isolated restore with reconciliation.
6. Fail/rollback drill and monitoring/error budget proposal; security and privacy exposure check of synthetic demo data.

Do not replace independent QA with previous developer self-check. Fix P0/P1 issues; capture remaining P2/P3 clearly. If third-party security audit or real screen reader not available, state NOT RUN and bound readiness claims.

Release gate: all required automated suites passing, no known critical/high exploitable finding, no cross-tenant leakage or monetary misstatement, restore verified, all core E2E journeys reproducible. Keep an evidence table with SHA and commands.

STOP after M7; recommend GO/NO-GO separately for demo and real-customer production.
```

## M8 — Fictional hosted demo, pilot, docs, video, portfolio

```text
AUTHORIZED MILESTONE: M8 ONLY. Prepare safe public demonstration and accurate presentation. Do not deploy, buy services, configure paid resources, write to external accounts or publish without explicit approval. Owner must authorize provider, account, region, environment and budget.

Deliverables:
1. Separate isolated demo database/workspace/secrets from any staging/customer environment; seeded synthetic data with enough realistic cases across roles, orders, exceptions, returns, COD.
2. Demo accounts/access mechanism that cannot be exploited to mint arbitrary users; prevent outbound real email/SMS/payments, PII ingestion, unapproved uploads, account changes and financial writes that could harm another visitor. Server-side protection and clear reset policy. No client data.
3. Local production-like release candidate first; hosted demo deployment only after explicit approval; health checks, HTTPS/security headers, logs, uptime limitations and cold-start disclosure.
4. README, setup guide, architecture/ERD diagrams, screenshots captured from real running app, short demonstration video storyboard, source attribution, concise case study with exactly supported claims; disclose Claude Code assistance and author's actual role accurately.
5. Merchant pilot kit: recruit 3–5 real users (future action; never fabricate), neutral task scripts, consent/privacy, metrics, feedback findings, fix plan and re-test. Separate pilot completion from demo launch.
6. Release Quality Passport: commit SHA, test results and skips, mobile/desktop metrics, code security findings, live provider status, backup/restore evidence and remaining risks, scores with proof.

Acceptance:
- Anonymous visitor can open demo, use guided fictional journeys and cannot access real data.
- Demo isolation and disabled operations verified in API negative tests, not merely hidden UI.
- Owner has repeatable instructions to rebuild/reset/redeploy and recover from failure.
- Every portfolio claim is supported by exact repo/test/screenshot evidence; no fabricated customer or revenue.
- Portfolio score, demo readiness and production readiness evaluated independently.

STOP after M8; no claim that customer production is approved unless its separate blockers are closed.
```

## Reusable milestone emergency prompt (when Claude starts over-scoping)

```text
STOP FEATURE WORK. Re-read CLAUDE.md and the currently approved milestone. List every change made outside its scope. Preserve existing work without destructive reset. Propose a minimal correction plan; mark unapproved code/dependencies NOT ACCEPTED. Do not delete user data or rewrite Git history. Continue only the approved acceptance criteria, then run honest verification and report.
```

## Reusable failed-test recovery prompt

```text
Do not skip, mock away or weaken the failing test. Reproduce it; classify product bug vs flaky test vs environment. Capture exact command, version, logs and expected/actual results. Fix root cause in the smallest change, add regression coverage, rerun impacted and broader gates, and document remaining uncertainty. A red essential gate blocks milestone acceptance.
```
