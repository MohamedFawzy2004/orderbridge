# Portfolio handoff: OrderBridge

| | |
|---|---|
| Date | 2026-11-25, Africa/Cairo |
| What | A reusable presentation package: positioning, the problems addressed, highlights, a curated screenshot showcase, a 3–5 minute demo script, local demo steps and honest limitations |
| Release | [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio) (GitHub pre-release) on `main`, after [PR #15](https://github.com/MohamedFawzy2004/orderbridge/pull/15) merged as `cd2d45d`; code as of `c2d313f` |
| Sources | [Case study](../14_PORTFOLIO_CASE_STUDY.md) · [Final closure report](../milestones/FINAL_CLOSURE_REPORT.md) · [Demo guide](../demo/DEMO_GUIDE.md) · [Screenshot index](../milestones/final-closure-screenshots/README.md) |
| Data | **Fictional only.** No merchant, customer, user session, pilot or revenue exists. Nothing below is a commercial result |
| Scope | **Frozen.** The approved portfolio scope M1–M8 plus the signature redesign and closure is complete. Deferred items (§7) are not planned work |

## 1. Positioning

OrderBridge is an Egypt-first e-commerce operations workspace designed for small and medium merchants to manage orders, shipments, delivery exceptions, returns and cash-on-delivery reconciliation.

It is not a storefront, a payment processor, a courier or an ERP. The question it answers: *what went wrong, who is responsible, what should happen next, and how do we know it is resolved?*

## 2. Problems it addresses

The pain below is the product hypothesis from the [PRD](../01_PRODUCT_PRD.md). It has **not** been validated with merchants (interviews planned, not conducted).

| Problem | What OrderBridge does |
|---|---|
| Fragmented order operations | Orders from manual entry, CSV import and a WooCommerce store in one list, with history and pagination at 5,000+ orders |
| Poor shipment visibility | Shipments with carrier events (CSV import), each with its own status track; a Control Tower with counts per governorate of the shipping address |
| Slow delivery issue resolution | An Action Center: one queue of issues with owner, severity, business-hours SLA and a required resolution |
| Unstructured returns | Returns and exchanges with eligibility, approval, receipt, inspection and a recorded resolution; quantity caps under concurrency |
| Courier COD discrepancies | Statement import with row diagnostics, strict line matching, review with reasons, separation of duties, immutable finalization and adjustments |
| Little operational insight | Server-computed KPIs, delivery-performance and open-issue maps, a status-flow (Sankey) chart and a carrier-by-stage heatmap, each leading to the records behind it |

## 3. Technical highlights

- **Multi-tenant by design:** every workspace route checks active membership from the session; a non-member gets 404. A permission-matrix test covers the full route inventory, with a cross-tenant object sweep.
- **Roles:** Owner, Operations manager, Support agent, Finance, Viewer; enforced by the API, not only hidden in the UI. MFA, server-side sessions, CSRF/Origin checks, rate limits, audit log.
- **PostgreSQL as the source of integrity:** money as integer piasters; database triggers for allocation caps and separation of duties; durable jobs, inbox and outbox without a queue broker.
- **Validated contracts:** shared Zod schemas between web and API; generated OpenAPI (116 paths, 128 operations).
- **Reliable integrations:** WooCommerce webhooks verified with constant-time HMAC and stored before acknowledgement; duplicates have no effect; out-of-order carrier events are held for review; failed jobs are searchable and retryable.
- **Operational analytics:** an interactive SVG map of Egypt's 27 governorates with three modes and drill-down; every value is an exact server count.
- **Recovery:** encrypted backup and a restore drill into a new isolated database.
- **Automated quality:** unit 658, integration 335 on real PostgreSQL (1 opt-in skipped), E2E on Chromium 38, Firefox 38 and WebKit 32 passed (8 / 8 / 14 skipped), 37 axe scans with 0 violations, bundle 536.3 of 560 KiB ([closure report §6](../milestones/FINAL_CLOSURE_REPORT.md)). Automated checks and AI-agent reviews are **not** an independent security assessment or human usability review.

**Architecture in one paragraph.** A modular monolith ([ADR-0001](../decisions/ADR-0001-modular-monolith.md)): React 19 + TypeScript + Vite + Tailwind on the web; Node.js 24 + Express 5 + Prisma on the API, split into domain modules (identity, workspaces, orders, shipments, exception center, returns, COD, integrations, jobs, audit, reporting) with lint-enforced boundaries; PostgreSQL 18 holds data, jobs and the inbox/outbox; a background worker runs the outbox relay, exception rules and SLA sweeps. Diagrams: [docs/diagrams](../diagrams/README.md), [05 Architecture](../05_ARCHITECTURE.md).

## 4. Screenshot showcase

All captures are real, from the running fictional demo: Chromium 156.0.8078.4, commit `c2d313f`, clean tree, signed in as the fictional owner ([metadata.json](../milestones/final-closure-screenshots/metadata.json)). Folder: `docs/milestones/final-closure-screenshots/`.

| # | Subject | Capture | Size |
|---|---|---|---|
| 1 | Operations Control Tower | [overview-viewport-1920.png](../milestones/final-closure-screenshots/overview-viewport-1920.png) | 1920×1080 |
| 2 | Egypt geographic operations map, in the Control Tower | [overview-viewport-1440.png](../milestones/final-closure-screenshots/overview-viewport-1440.png) | 1440×900 |
| 3 | Map mode: shipment distribution | [map-shipments-1920.png](../milestones/final-closure-screenshots/map-shipments-1920.png) | element, 1920 |
| 4 | Map mode: delivery performance | [map-performance-1920.png](../milestones/final-closure-screenshots/map-performance-1920.png) | element, 1920 |
| 5 | Map mode: open issues | [map-issues-1920.png](../milestones/final-closure-screenshots/map-issues-1920.png) | element, 1920 |
| 6a | Governorate selected (Cairo) with its breakdown | [map-cairo-selected-1920.png](../milestones/final-closure-screenshots/map-cairo-selected-1920.png) | element, 1920 |
| 6b | Drill-down: shipments filtered to Cairo | [shipments-cairo-drilldown-1440.png](../milestones/final-closure-screenshots/shipments-cairo-drilldown-1440.png) | 1440 |
| 7 | Status flow (Sankey) | [status-flow-1920.png](../milestones/final-closure-screenshots/status-flow-1920.png) | element, 1920 |
| 8 | Carriers by stage (heatmap) | [carrier-heatmap-1920.png](../milestones/final-closure-screenshots/carrier-heatmap-1920.png) | element, 1920 |
| 9 | Order management | [orders-viewport-1920.png](../milestones/final-closure-screenshots/orders-viewport-1920.png) | 1920×1080 |
| 10 | Order Command Center | [order-journey-viewport-1920.png](../milestones/final-closure-screenshots/order-journey-viewport-1920.png) | 1920×1080 |
| 11 | Order Journey (order, shipment and COD tracks) | [order-journey-viewport-1440.png](../milestones/final-closure-screenshots/order-journey-viewport-1440.png) | 1440×900 |
| 12 | Action Center | [action-center-viewport-1920.png](../milestones/final-closure-screenshots/action-center-viewport-1920.png) | 1920×1080 |
| 13 | Returns management | [returns-viewport-1920.png](../milestones/final-closure-screenshots/returns-viewport-1920.png) · [return detail](../milestones/final-closure-screenshots/return-detail-viewport-1440.png) | 1920×1080 · 1440×900 |
| 14 | COD reconciliation (statement lines) | [cod-statement-viewport-1920.png](../milestones/final-closure-screenshots/cod-statement-viewport-1920.png) | 1920×1080 |
| 15 | WooCommerce integration | [integration-detail-viewport-1920.png](../milestones/final-closure-screenshots/integration-detail-viewport-1920.png) | 1920×1080 |
| 16 | Mobile experience | [overview-390.png](../milestones/final-closure-screenshots/overview-390.png) · [action-center-detail-390.png](../milestones/final-closure-screenshots/action-center-detail-390.png) | 390 px |

The map counts shipments by the governorate in the shipping address. It shows no vehicle, position, route or GPS fix.

## 5. Demonstration script (about 4 minutes)

Run the demo first (§6). Browser window 1440×900. Sign in as the owner unless a step says otherwise.

| Time | Screen | Show | Say |
|---|---|---|---|
| 0:00–0:30 | Overview | KPI strip, then the Egypt map | "Small online shops in Egypt run on cash on delivery. OrderBridge puts orders, shipments, problems, returns and courier cash in one workspace. Every number here is counted on the server from the records." |
| 0:30–1:05 | Overview map | Switch Shipments → Delivery performance → Open issues; choose Cairo; **Open these shipments** | "These are shipments per governorate of the delivery address, not live tracking. Any number leads to the records behind it." |
| 1:05–1:30 | Status flow, carrier heatmap | Point out the widest flow and the darkest heatmap cell | "Where parcels go after pickup, and which carrier is stuck at which stage." |
| 1:30–2:00 | Orders › an order | Command Center and Order Journey | "Order, shipment and COD each keep their own status. One never overwrites another." |
| 2:00–2:35 | Action Center (operations manager) | A breached issue: owner, SLA, resolve requires a note | "One queue, most urgent first. Nothing closes without an owner and a resolution." |
| 2:35–3:00 | Returns (support agent) | The partly approved return; receiving too many is refused | "You can't receive more than was approved or delivered." |
| 3:00–3:35 | COD (finance) | The short line in review; **Approve** disabled for the importer | "A short payment is never matched automatically, and the person who imported a statement can't approve it. A refund decision is a record, never a payment." |
| 3:35–3:55 | Integrations | The simulated WooCommerce store, sync jobs | "Signed webhooks, stored before they're acknowledged; duplicates change nothing." |
| 3:55–4:15 | Viewer, then Team | Masked phone, no actions; the invite refused in demo mode | "Roles are enforced by the server. Fictional data, portfolio project, not a hosted service." |

Longer walkthrough with expected results: [demo guide §2](../demo/DEMO_GUIDE.md) and the [owner acceptance checklist](../OWNER_ACCEPTANCE_CHECKLIST.md).

## 6. Run the demo locally

Needs Node.js 24, npm 11 and Docker Desktop.

```bash
npm ci
npm run setup:env      # once: git-ignored .env with fresh random secrets
npm run db:up          # PostgreSQL 18 in Docker
npm run build
npm run demo:reset     # recreates only orderbridge_demo, seeds it through the real API
npm run demo:start     # http://localhost:4173, demo mode on
```

- **Accounts:** `owner@`, `ops@`, `support@`, `finance@`, `viewer@demo.orderbridge.test`. The shared password is in the git-ignored `.demo/demo.env` written by `demo:reset`; it is never committed or printed.
- **Reset:** stop `demo:start`, then `npm run demo:reset`. It refuses any database not ending in `_demo` and any database with open connections.
- **Demo mode:** a banner on every page; account, team and store-connection changes refused (`DEMO_RESTRICTED`); no email or storefront call leaves the process.

## 7. Honest limitations and deferred scope

Not part of this release, and not claimed:

- No public hosting or production deployment; no monitoring or alerting.
- No real carrier API: carrier data comes from CSV; Bosta is an adapter target. No live courier or GPS tracking.
- No money moves: COD records and refund decisions never execute a payment or transfer.
- English copy only; the layout is RTL-ready, full Arabic localization is deferred.
- No historical KPI sparklines or COD waterfall chart.
- No independent penetration test, independent financial-integrity review, commercial legal review or merchant pilot.
- Known open item: the COD statement review command stores its idempotent response outside its transaction (R-072, P3). A retry can be refused, but cannot apply twice.
- **Human checks still open:** the manual screen-reader pass ([NVDA walkthrough](../accessibility/NVDA_WALKTHROUGH.md)) and the [owner acceptance checklist](../OWNER_ACCEPTANCE_CHECKLIST.md) are **NOT RUN** until a person performs them. Usability sessions: NOT RUN.

## 8. Short descriptions to reuse

**One line.** OrderBridge: an Egypt-first operations workspace for small online merchants, covering delivery exceptions, returns and courier cash-on-delivery reconciliation in one auditable flow.

**Feature summary.** Orders from manual entry, CSV and WooCommerce; shipments and carrier events; an Action Center with owners and business-hours SLAs; returns and exchanges; COD statement reconciliation with separation of duties; a Control Tower with an Egypt governorate map, status flow and carrier heatmap; roles, MFA, audit log, exports, retention, encrypted backup and a fictional demo mode.

**Built with.** React 19, TypeScript, Vite, Tailwind; Node.js 24, Express 5, Prisma, PostgreSQL 18; Vitest, Playwright and axe. Code, tests and most documentation written by an AI coding agent (Claude Code) under the owner's direction ([case study §2](../14_PORTFOLIO_CASE_STUDY.md)).
