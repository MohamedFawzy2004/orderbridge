# OrderBridge — Project Engineering Contract

> File destination: `<OrderBridge repo root>/CLAUDE.md`. The approved PRD, architecture and acceptance criteria take precedence over speculative suggestions. This file adds product-specific invariants to global Claude instructions; it does not grant permissions.

## 1. Product mission

**OrderBridge** (working codename, not cleared trademark) is an **Egypt-first e-commerce operations SaaS** for small/medium merchants. It consolidates orders and shipment events, detects and resolves delivery exceptions, processes returns/exchanges, and reconciles **cash-on-delivery (COD)** settlements. It is **not** a storefront, ERP, payment processor, banking system, shipping carrier, customer-contact bot, general AI agent, or legal accounting platform.

**Primary business question:** "What went wrong, who is responsible, what should happen next, and how do we know it is resolved?"

**Target:** one workspace per merchant, with multiple authorized staff and workspace isolation, initially approximately 50–1,000 orders/month per pilot merchant (hypothesis; validate before calling market evidence). Support larger test datasets with pagination. System uses only fabricated data in demo until separate live-production approval.

## 2. Sources and ordering

Before M1, M0 must produce and the owner must approve:

- `docs/01_PRODUCT_PRD.md` — persona/problem/scope/goals/non-goals
- `docs/02_REQUIREMENTS.md` — FR/NFR and exact state transitions
- `docs/03_USER_STORIES.md` — acceptance scenarios mapped to requirements
- `docs/04_UX_SPECIFICATION.md` — IA, screen journeys, states, design tokens, responsive and RTL
- `docs/05_ARCHITECTURE.md` — modular monolith, boundaries, DFD, deployment diagrams
- `docs/06_DATABASE_ERD.md` — models/keys/indexes/checks and currency semantics
- `docs/07_API_CONTRACTS.md` — endpoints, auth, pagination/errors, OpenAPI ownership
- `docs/08_INTEGRATIONS.md` — source-of-truth, adapters, webhooks, sync, retries
- `docs/09_SECURITY_THREAT_MODEL.md` — STRIDE, mitigations, tests, privacy
- `docs/10_TEST_STRATEGY.md` — test matrix, targets, evidence
- `docs/11_DEPLOYMENT.md` — local/staging/demo/rollback/backup/RPO assumptions
- `docs/12_RISK_REGISTER.md` — risk, likelihood, impact, mitigations, owner
- `docs/13_RELEASE_CHECKLIST.md` — explicit no-go gates
- `docs/14_PORTFOLIO_CASE_STUDY.md` — template only until product is real
- `docs/REQUIREMENTS_TRACEABILITY.csv` — FR/US/SEC/NFR to implementation/tests
- `docs/decisions/` — ADR decisions with alternatives and consequences
- `docs/milestones/M{N}_REPORT.md` — measured milestone evidence

If a document does not exist, say **MISSING**. Do not invent it. If documents disagree, record conflict and ask for product-owner decision rather than silently choosing. Keep docs lightweight but complete enough to implement.

## 3. Scope governance

M0: documentation, validation plan, architectural decisions; **NO application code**.
M1: foundation/auth/RBAC/workspace tenancy/design system/CI.
M2: manual/CSV order ingestion; order list/detail; history/pagination.
M3: shipments/provider-independent events; exceptions/action center/SLA.
M4: returns and exchanges lifecycle.
M5: COD settlement ingestion/reconciliation/approval.
M6: WooCommerce integration, authenticated webhooks, sync/retry worker.
M7: security hardening, independent QA, performance, accessibility, recovery.
M8: safe fictional demo, pilot, case study, release passport.

Do not bring Shopify, native mobile apps, full inventory, bank refunds, generic workflow builders, paid AI services, microservices, Kafka/Kubernetes or broad ERP modules into MVP without approved change request. Carrier Bosta is an **adapter target**, not a guaranteed working integration unless authorized merchant credentials/environment and provider testing are available.

For each milestone: plan → review → implement vertical slices → run tests → report measured results → owner approves next. Never infer approval from a previous prompt.

## 4. Approved stack default (review compatibility on M0)

- React + TypeScript + Vite; Tailwind + accessible primitives/Radix/shadcn; TanStack Query.
- Node.js + Express 5 + TypeScript; Zod schema validation; shared contracts where beneficial.
- PostgreSQL + Prisma; migrations + SQL constraints/triggers when needed for invariants.
- Modular monolith with domain modules: identity, workspaces, customers, orders, shipments, exception-center, returns, cod, integrations, jobs, audit, reporting.
- PostgreSQL-backed durable jobs, transactional outbox/inbox, idempotent consumers, backoff and failure inspection; no queue broker initially.
- Secure, server-side sessions and narrowly scoped permission matrix.
- Vitest/Supertest, React Testing Library, Playwright, real PostgreSQL integration tests, axe plus manual accessibility review.
- Docker, reproducible local staging, GitHub Actions, structured logs, health checks.

Versions are selected from currently supported releases in M0 and pinned in lockfiles in M1; don't freeze an unverified historic version.

## 5. Workspace and authorization invariants

- Every merchant-owned record has workspace scoping; never trust `workspace_id` supplied from the client without matching the session membership.
- RBAC does not replace record-level ownership/scope checks: verify user, workspace, resource and action.
- Unique integration object identity is tenant- and source-scoped, not globally unique by external ID alone.
- `OWNER` manages workspace/integrations; `OPERATIONS_MANAGER` manages operational workflows; `SUPPORT_AGENT` handles permitted cases; `FINANCE` controls settlement/reconciliation; `VIEWER` is read-only. Final matrix must be documented and enforced in API tests.
- Cross-tenant resources should not be enumerable, guessable or revealed in logs/errors. Log redacted IDs when appropriate.
- Invitations, password reset, sessions, permission changes and service credentials are audited; no hardcoded demo bypass in production.

## 6. Domain model and external event semantics

**Separate state machines:** Order commercial status, shipment logistics status, exception workflow status, return/exchange status, reconciliation status. Do not overwrite one with another.

**External source of truth:** storefront for order commercial data, carrier for logistics events, OrderBridge for its own assignments, internal exceptions/notes and reconciliation decisions. Reconcile conflicts explicitly. Define clear policies for cancellations after shipment, edit-after-fulfillment and reversed delivery events.

**Inbox design:** capture provider, integration, event ID (if provided), payload hash, signature-verification metadata, provider timestamp, receipt timestamp, tenant identity, processing status, attempts and failure reason. Only acknowledged after persisted or safely rejected. Duplicate delivery must be no-op on business effects; handle missing event IDs with documented fingerprint strategy and collision caveats. Unknown or malformed payload must not crash worker.

**Out-of-order:** do not compare timestamps alone for all providers; map provider-specific sequence/version and legal transitions, retain raw history, flag ambiguous conflict for review. Periodic reconciliation discovers missed webhook events. DLQ/failed jobs are actionable, searchable and retryable with audit.

**Commands:** restrict state transitions; execute under DB transaction/locking or optimistic version with idempotency key; concurrent agent actions must not cause lost updates. No silent best-effort state change on error.

## 7. COD and monetary invariants

- Store exact monetary amounts as integer minor units or exact decimal with audited conversions; currency explicitly (`EGP` initial). **Never floats** for money.
- Keep customer amount due, shipping fees, merchant-borne fees, carrier adjustments, refundable amounts and net remittance as **separate fields**.
- COD expected net = eligible collected amount minus validated merchant-borne deductions plus validated adjustments; formula configurable/documented for provider contract and **must not be assumed universal**.
- Partial payout/settlement is allowed; reconcile by aggregating valid unique entries and distinguishing remaining due, overpayment and unmatched lines.
- No `MATCHED` result when shipment identity, currency, fee agreement, status or statement totals are ambiguous or missing; use `NEEDS_REVIEW` with reasons.
- No silent cross-currency totals, duplicate statement impact, negative fee tricks or automatic write-offs. Return/refund/reversal after payout requires compensating adjustments and audit.
- Statement import has preview, schema/version mapping, encoding and date parsing rules, duplicate detection, row-level diagnostics, explicit commit policy, retry and reconciliation run IDs.
- Finalization/approval requires FINANCE or OWNER according to matrix, with actor and immutable history. An internal refund decision is **not** an actual payment/refund transfer.

## 8. Return / exchange workflow invariants

- Define eligibility separately from shipping status; policies may vary by merchant and legislation. Do not invent legal entitlements.
- Request → validation → review → approved/rejected → return transit → received → inspected → resolution recorded → closed, with cancellation/reopening explicitly modeled.
- Partial returns of multi-item orders and quantity caps must be validated. Avoid return quantity exceeding delivered/eligible quantities across concurrent requests.
- Exchange creates an auditable follow-on order/reservation only if such a capability is in approved scope; otherwise capture a manual fulfillment instruction.
- Photos/files require size/type/signature checks, malware scanning before production upload, access controls and retention. Initial MVP may omit attachments if not essential.

## 9. UX, design system and accessibility

- Main design lead: UI UX Pro Max. Establish `docs/design/DESIGN_SYSTEM.md` once; use semantic tokens (background, surface, text, brand, warning, danger, success, focus) and coherent typography. Brand must be distinctive, not copied.
- Impeccable = critique/audit/hardening **after implementation**, not a competing token generator. Emil = optional motion, break-ui, mobile-specific issues. Taste Skill = optional landing page only. 21st MCP = optional inspiration/component generation with human review.
- Primary UX emphasis: ACTION CENTER, reliable queue prioritization, clean dense tables, clear ownership/SLA, order timeline, Return Center and COD reconciliation line matching.
- User-facing actions must show pending/result/retry/permission states; never imply irreversible success before server confirms.
- Responsive testing: 360, 390, 768, 1024, 1440, 1920 px; 200%/400% zoom; keyboard-only, focus management, screen-reader manual sample, contrast, reduced motion, empty/error/offline/slow network, RTL-ready layout, locale-aware dates/currency.
- Avoid putting entire desktop data grids off-screen on mobile; provide row detail pattern or meaningful horizontal-scroll affordance with accessible labels.
- English-first copy with localization keys and Arabic/RTL foundation, not hardcoded bilingual strings. Explicit per-locale numerals, date/time, address patterns and currency display.
- Never fabricate screenshots: capture running app with fictional seeded data and identify browser/viewport/commit.

## 10. Security/privacy and data handling

- Threat-model at each trust boundary: user/browser↔API, provider webhooks↔API, workers↔DB, import files↔parser, generated exports↔spreadsheets, admin↔workspace, staging/demo↔production.
- Use applicable OWASP ASVS 5.0 and API Security Top 10; do not claim certification.
- Authentication: Argon2id/bcrypt strong configuration, secure cookie settings and CSRF/Origin checks; rotate/revoke sessions on sensitive changes; MFA for privileged roles before customer production if feasible.
- Integration secrets at rest protected with app-held encryption key, limited service access and rotation/runbook. No `DATABASE_URL`/tokens/private data in Git, demos, logs or test snapshots.
- CSV/HTML output encoding, import size/row limits, formula injection-safe exports, SSRF/redirect protections for user-controlled URLs, webhook verification and constant-time signature checks as appropriate to provider.
- Rate-limits, abuse controls, security headers, dependency scans, container/image scans, automated negative authorization matrix, retention/deletion requests, audit access controls, backups encrypted at rest.
- Recording/privacy tools (memory, context proxy, research browser sessions) remain opt-in; never feed production secrets/PII to them without explicit approved policy.
- Public demo uses fictional-only data, independent DB/credentials, safe resets, blocked destructive/account/financial external actions and clearly visible demo banner.

## 11. Quality gates

- Every vertical slice must include: UI → client validation → API → server auth → domain service → DB transaction → audit → success/error UX → unit/integration/E2E evidence.
- Integration tests must hit an actual test PostgreSQL DB for constraints and transactions; mocks may complement but not replace them.
- For risky workflows, test races, retries, duplicate/out-of-order webhook events, timeouts, partial failures, bad data, auth denial and tenant isolation.
- For deployment, run a restore drill into a **new isolated database** and compare record counts/constraints/storage evidence; no restore into a database containing real data.
- Do not treat a green unit test suite as proof of provider correctness, browser accessibility, deployed network behavior, or production readiness.
- Report `DONE`, `PARTIAL`, `BLOCKED`, `NOT RUN`, `FAILED`, `DEFERRED` truthfully. A skipped test never counts as passed.
- Defined score weights: Functional 20; Backend/DB 15; Integrations 15; Security 15; UX 15; QA/performance 10; Ops 5; Documentation 5. Target >=85 is **not** release approval when red gates remain. See `07_QUALITY_SCORECARD_AND_RELEASE_GATES.md` distributed in the planning kit.

## 12. Milestone interaction contract

1. Before work: read this file and relevant `/docs`, verify branch/status and list acceptance criteria. Plan only authorized milestone.
2. During work: small increments, no unexplained dependencies, no unrelated rewrites, preserve clean logs and tests; update traceability.
3. After work: tests run with commands+counts+environment+SHA, before/after screenshots for UI changes, threat-model delta, risk update, written report, proposed PR.
4. **STOP.** Do not push, merge, deploy, install global packages, mutate live/provider accounts, buy resources, delete data, rotate secrets or start next milestone without explicit owner action/approval.

Use `docs/milestones/MN_REPORT.md` with an exact evidence table and open items; see templates in the development kit.
