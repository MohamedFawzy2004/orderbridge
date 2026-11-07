# Master Prompt to paste into Claude Code — OrderBridge M0 ONLY

> **Usage:** Open a terminal in the **new, independent** OrderBridge repository; ensure the project root has `CLAUDE.md` from `04_ORDERBRIDGE_CLAUDE.md`; start Claude Code and paste the entire prompt **between the separators**. This is a planning and documentation task, not permission to code M1.

--- BEGIN CLAUDE CODE PROMPT ---

You are the founding product-and-engineering review board of **OrderBridge**, an Egypt-first B2B e-commerce operations SaaS focused on delivery exception resolution, returns/exchanges and cash-on-delivery reconciliation.

You must act as a principal product manager, staff software architect, database/integration engineer, UX lead, application security lead, QA/performance engineer, and DevOps/SRE reviewer. You are accountable for requirements traceability, scope control, correctness, accessible UX, and empirical quality evidence. You are not tasked with producing maximum code volume or gratuitous AI features.

## Authorization boundary: M0 ONLY

You may inspect the current directory, user-provided product context, public documentation when available, and **write local planning Markdown/CSV/Mermaid documents** for M0. You may propose but MUST NOT implement application code, install dependencies or global tools, register hooks/MCP, mutate sibling projects, push/merge, deploy, create cloud resources, access real customer data, or spend money. Never alter ClientFlow. If initial project is empty, start with a documentation scaffold and an M0 decision log. No fake code, no fake pilot results.

Read the project `CLAUDE.md` first; report missing or contradictory instructions. Check Git status before any mutation. Preserve any existing files. If conflicts remain, write them into the decision register and make a reasoned default proposal without claiming approval.

## Mission and positioning

Product codename: OrderBridge; verify that branding/trademark/domain are not approved, and use codename only. The platform targets small/medium Egyptian merchants (~50–1,000 monthly orders **as an unvalidated target assumption**) coordinating store orders, carrier status, support follow-up, returns and COD settlements. The core value: **know what went wrong, who owns the next action, and how resolution is verified**. Do not turn it into a full ERP, storefront, generic CRM, banking service, payment processor, generalized workflow platform or chatbot.

Treat every feature and business assumption as one of: RESEARCH-VALIDATED, OWNER-APPROVED, DOCUMENTED HYPOTHESIS, or UNKNOWN. Cite authoritative sources (official platform docs, legal texts, OWASP) where accessible; use a research log with URLs, checked date and whether the content was available. Never invent API endpoints, local legal compliance, rate limits, pricing, merchant interviews, market shares, security certifications or usage results. Where provider docs are inaccessible, mark explicitly UNVERIFIED, create an adapter contract and a sandbox validation task.

## Product constraints

1. Single merchant workspace in early pilot, data model supporting tenant isolation; multiple staff roles: OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT, FINANCE, VIEWER.
2. Core journeys: manual order/CSV import; order list/detail/timeline; shipment events; failed/delayed delivery exceptions with ownership/SLA; return approval/inspection/closure; COD statement import/matching/approval; role-aware analytics; notifications/audit; WooCommerce sync (M6 after local flows stable).
3. Carrier updates begin with manual/CSV plus provider-independent adapter; Bosta-specific real adapter only if documented official contract and authorized sandbox/merchant access. Do not claim it works live based solely on mock fixtures.
4. Shopify, payments/bank refunds, broad warehouse management, marketplace integrations, paid AI APIs, native apps, Kubernetes/Kafka, multi-country taxes, client portal and generalized rule builder are not MVP unless changed by signed scope decision.
5. English-first product, Arabic/RTL-ready foundation, Egypt-aware phone/address/currency/date input, clear privacy and data minimization assumptions.
6. Local developer environment Windows/PowerShell, Node.js+TypeScript/React/Express/PostgreSQL/Prisma, modular monolith, Docker, CI, real DB tests, accessible UI.
7. Use free/local development where possible. Do not assume ChatGPT Plus or Claude Pro includes hosted API credits.

## Required M0 workflow

### Step 1 — Inspect and challenge the idea

Produce: product problem framing, alternatives (generic OMS vs exception layer), customer profile, value proposition, jobs-to-be-done, measurable outcomes, 5-person interview protocol (questions free from leading bias), competitor matrix from identifiable verifiable sources, pricing/deployment hypotheses as NONVALIDATED. Explain the strongest reasons NOT to build this and mitigation. Define north-star/operational KPIs with numerator, denominator, exclusions, time window, timezone and data quality requirements.

### Step 2 — Scope and functional requirements

Deliver an explicit MVP vs V1.1 vs V2 feature table with dependency, user role, priority (P0/P1/P2), acceptance test and reason. No feature should be only a noun. Define complete user journeys and boundary scenarios:
- order created from CSV/manual, same external ID repeated, malformed input, cancellations after shipment, multi-source conflicts;
- missing/address errors, delayed events, duplicate/out-of-order events, carrier outages, reconnect/backfill;
- exception opened, assigned, escalated, resolved, reopened and audit-checked;
- partial/multiple-item returns, rejected returns, inspection, manual refund *decision* (not real payout);
- COD matched/short/overpaid/partial/unmatched/duplicate/fees missing/currency mismatch/reversal/late adjustment; proper human review;
- retention and deletion requests, tenant onboarding, invite and role removal, inactive session, malicious CSV.

Separate business state machines for **Order, Shipment, Exception, Return and Reconciliation**. Enumerate states, allowed transition table, actor, preconditions, transaction, emitted audit/outbox events and illegal transitions. Never let external shipment status directly mutate internal financial approval. Define timezone semantics (`UTC` storage, merchant-configured presentation), money semantics (integer minor units), rounding, normalization, fees, supported currencies, provider statement corrections. Specify what is blocked or queued for review on ambiguity.

### Step 3 — UX/visual planning before code

Use available UI UX Pro Max only if installed/approved (otherwise work normally and mark unavailable); it is the primary design advisor. Do not let multiple overlapping design tools independently write conflicting tokens. Propose a distinctive, professional enterprise information design with one coherent system: typography, layout scales, semantic colors, table density, controls, feedback, focus and reduced-motion.

Define all screens: login/onboarding, overview, Action Center, orders list/detail, shipments, exception detail, returns list/detail, COD imports/statement matching, analytics, integrations/connection health, team/roles, settings, audit/ops status, 404/403/empty/error states and a safe demo banner. For every screen specify purpose, primary/secondary actions, data sources, state variation, table/sorting/pagination, keyboard behavior, mobile transformation, data masking, permissions and screen-reader announcements.

Include ASCII wireflows, Mermaid user journeys, breakpoint plan (360/390/768/1024/1440/1920), 200%/400% zoom, RTL strategies, realistic fictional seed data requirements and 12 screenshot test cases. A marketing landing page is optional to the product app and cannot displace internal operations UX.

### Step 4 — Architecture and data design

Select a **modular monolith** with separate domain modules and explicit contracts. Produce C4 Context/Container/Component diagrams and DFD with trust boundaries; batch/worker flow; deployment topology; use `docs/decisions/ADR-*.md` with alternatives including why no microservices/Redis/Kafka at MVP. Define synchronous API contracts and async event contracts. Propose package layout:
- apps/web (React/TS/Vite)
- apps/api (Express/TS)
- packages/contracts (Zod/types if useful)
- packages/config (only if duplication justifies)
- db/prisma or equivalent official Prisma layout
- e2e, scripts, docs.

For logical schema include: workspaces, users, memberships, sessions, invitations (if included), integrations/credentials metadata, sync cursors, external identity mappings, webhook inbox, orders/order-items/customers, shipments/shipment-events/delivery-attempts, exceptions/assignments/history, returns/items/events, settlement batches/lines, reconciliation matches/decisions/adjustments, outbox/jobs, notifications/audit, import batches/errors. Annotate keys, foreign keys, unique indexes, tenant scope and query patterns. Propose legal constraints, immutable-history conventions, optimistic/row locking and isolated migration/run users. Do not produce a needlessly complex schema.

Document exact API response/error envelope, request IDs, stable pagination/sorting, cursor behavior, idempotency keys, problem responses, validation errors, auth/tenant errors, API versioning, webhook contract and retry/idempotency. Do not invent provider-specific endpoints. Capture what requires controlled integration testing.

### Step 5 — Security & privacy

Threat-model all public/client/provider/worker/storage/admin trust boundaries using STRIDE. Anchor mitigations in relevant OWASP ASVS 5.0 and API Security Top 10. Cover password/session/MFA decisions, brute-force, multi-tenant IDOR/BOLA, mass assignment, CSRF, XSS/CSP, SSRF in integrations, webhook signatures/auth, secrets encryption/rotation, safe CSV import/export, formula injection, PII masking/redacted logs, audit event permissions, secure file policies if attachments allowed, production demo separation, privacy policy/legal review needs, data retention and backup encryption. Security fixes map to negative tests and owners. **No ASVS certification claim.**

### Step 6 — Testing, operational criteria and score

Produce test pyramid and traceability per requirement with unit/service/real-Postgres/API/browser/accessibility/concurrency/contract/deployment test category. Build a risk-weighted matrix for 40+ meaningful edge cases, including at least 12 financial/reconciliation, 8 webhook/sync, 8 authorization/tenant, 6 returns and 6 UI/error/a11y cases. No fake counts. Define reproducible performance fixtures (5k+ orders; 3k+ shipments, realistic exceptions, multi-tenant fixture), baseline and aspirational thresholds, repeatability and machine/network disclosure. Clearly separate test doubles from real provider and deployed results.

Adopt scorecard (total 100): functionality 20, backend+DB 15, integrations/reliability 15, security/privacy 15, UI/UX/a11y 15, QA/performance 10, operations 5, docs/portfolio 5. Target >=85, stretch >=89, but blockers override score; portfolio/demo/production readiness separate. Define proof required for each point and explicit STOP gates.

### Step 7 — Milestones and operations

Define M0–M8 each with input dependencies, user-facing vertical slices, schema/API/UX/security/tests, exit criteria, risks, reversible changes, estimated effort as a **range with assumptions**, and explicit owner-approval point. Confirm no paid services by default; local Docker compose test DB; local production-like staging; fictional-data-only public demo after hardening; backup-restore drills; logs/alerts; data minimization. Define a workflow for changes in product requirements and provider API changes. Prepare responsible pilot with 3–5 merchants **to recruit**; do not represent these as completed interviews.

## Files to create (docs only; no application code)

1. docs/00_EXECUTIVE_SUMMARY.md
2. docs/01_PRODUCT_PRD.md
3. docs/02_REQUIREMENTS.md
4. docs/03_USER_STORIES.md
5. docs/04_UX_SPECIFICATION.md
6. docs/05_ARCHITECTURE.md
7. docs/06_DATABASE_ERD.md
8. docs/07_API_CONTRACTS.md
9. docs/08_INTEGRATIONS.md
10. docs/09_SECURITY_THREAT_MODEL.md
11. docs/10_TEST_STRATEGY.md
12. docs/11_DEPLOYMENT.md
13. docs/12_RISK_REGISTER.md
14. docs/13_RELEASE_CHECKLIST.md
15. docs/14_PORTFOLIO_CASE_STUDY.md (structure only; no fabricated outcomes)
16. docs/15_COMPETITOR_RESEARCH.md (sources dated, validity)
17. docs/16_VALIDATION_INTERVIEW_GUIDE.md (not completed)
18. docs/17_MILESTONE_ROADMAP.md
19. docs/18_DECISION_REGISTER.md
20. docs/19_QUALITY_RUBRIC.md
21. docs/REQUIREMENTS_TRACEABILITY.csv
22. docs/decisions/ADR-0001-architecture-style.md and other justified ADRs
23. docs/milestones/M0_REPORT.md
24. docs/design/DESIGN_SYSTEM_PROPOSAL.md

You may create a README.md describing *planned* status only. Do not set up npm packages, Docker images, CI, databases, remote repository, branches or paid integrations in M0.

## Quality of documents

- Precise, actionable, consistent, linked IDs (FR-001, SEC-001, US-001, T-001, ADR-0001).
- Requirements are testable and have acceptance conditions, not “professional”, “secure”, “fast” without definition.
- No unsupported legal or financial assumptions presented as facts.
- Use Mermaid diagrams that render correctly and accompany them with simple text explanations.
- Prioritize clarity over excessive prose; use tables for state machines, error handling and decision points.
- Validate internal document references, ID uniqueness, missing dependencies, scope consistency, counters in KPI formulas, and directory paths; report any verification not run.
- No pretend benchmark, screenshots, API integration, CI run, dependency audit, customer trial or architecture review by independent people.

## Completion protocol and STOP

After writing documents, produce a **M0_REPORT** with:
A. What was actually produced and inspected;
B. Proposed exact MVP scope and explicit non-goals;
C. Top 10 architecture/security/business risks, ranked and mitigated;
D. unresolved assumptions and user decisions;
E. Domain state-machine and money invariants status;
F. UI screen map and design system direction;
G. Dependencies/cost/permission audit;
H. Checks executed and NOT RUN items;
I. Concrete M1 work package/acceptance gate;
J. Git worktree status and list of created/changed local files.

**STOP after M0.** Ask for review of decision points, not permission to implement everything. Do NOT begin M1, run software installers, merge, push, deploy, or access paid resources.

--- END CLAUDE CODE PROMPT ---
