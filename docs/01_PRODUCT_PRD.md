# 01 — Product Requirements Document (PRD)

| Field | Value |
|---|---|
| Product | **OrderBridge** (working codename — trademark **not cleared**, see DR-001) |
| Status | **APPROVED BASELINE** (owner, 2026-11-08); changes only via change request ([17 §3](17_MILESTONE_ROADMAP.md#3-change-request-workflow)) |
| Version | 0.1.0 (M0) |
| Date | 2026-11-08 (Africa/Cairo) |
| Owner | Product owner (repository owner) — approval pending |
| Inputs | [CLAUDE.md](../CLAUDE.md), [reference/09](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md), [15_COMPETITOR_RESEARCH.md](15_COMPETITOR_RESEARCH.md) |
| Downstream | [02_REQUIREMENTS.md](02_REQUIREMENTS.md), [03_USER_STORIES.md](03_USER_STORIES.md), [04_UX_SPECIFICATION.md](04_UX_SPECIFICATION.md), [17_MILESTONE_ROADMAP.md](17_MILESTONE_ROADMAP.md) |

### Claim tags used in every M0 document

| Tag | Meaning |
|---|---|
| **RESEARCH-VALIDATED** | Confirmed from a cited public source on the stated date (see [15](15_COMPETITOR_RESEARCH.md) research log). Date-bound. |
| **OWNER-APPROVED** | Written approval by the product owner. **No M0 item carries this tag yet.** CLAUDE.md content is treated as owner-given constraints. |
| **DOCUMENTED HYPOTHESIS** | A reasoned assumption that must be validated (interviews, pilot, provider sandbox) before it is called evidence. |
| **UNKNOWN** | Not known; a research or decision task exists. |

---

## 1. Problem framing

**Primary business question (from CLAUDE.md §1):** *"What went wrong, who is responsible, what should happen next, and how do we know it is resolved?"*

Egyptian small/medium online merchants commonly sell through a storefront (e.g. WooCommerce or a local store builder), ship through one or more couriers, and collect a large share of revenue as **cash on delivery (COD)** that the courier later remits net of fees. *(DOCUMENTED HYPOTHESIS H-01: COD is a material share of order value for target merchants — to be measured in interviews; no market statistic is claimed.)*

The hypothesised pain is not "creating orders" — storefronts already do that — but the **gaps between systems**:

| Gap | What goes wrong (hypothesis H-02) | Today's workaround (hypothesis) |
|---|---|---|
| Order ↔ shipment | Failed deliveries, parcels stuck in transit, return-to-origin, cancelled-after-shipping | Staff refresh the courier portal; WhatsApp threads; memory |
| Shipment ↔ customer outcome | Nobody owns a failed delivery; no SLA; repeated attempts unnoticed | Ad-hoc calls, no queue |
| Return ↔ order | Partial returns, quantity confusion, refund decisions lost | Spreadsheet or notebook |
| Courier statement ↔ expected cash | Short payments, unexplained fees, duplicate lines, missing parcels in remittance | Manual line-by-line comparison in spreadsheets, often skipped |

### 1.1 Generic order system vs exception layer

| Dimension | Generic order-management system (OMS) | OrderBridge — exception & reconciliation layer |
|---|---|---|
| Unit of work | The order | The **problem** (exception, return case, unmatched settlement line) |
| Default screen | Order list | **Action Center** — what needs a human now, ranked |
| Truth model | Usually "OMS is the master" | Storefront owns commercial facts; carrier owns logistics events; OrderBridge owns assignments, decisions and reconciliation ([reference/09 §A](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md)) |
| Statuses | One status field | **Five separate state machines** (order, shipment, exception, return, reconciliation) — ADR-0005 |
| Money | Order total | Customer amount due, fees, adjustments, expected vs actual remittance as **separate integer fields** — ADR-0004 |
| Success metric | Orders processed | Exceptions resolved within SLA; reconciliation discrepancies explained |
| Replaces storefront? | Often | **No** — integrates with it |

**Positioning (DOCUMENTED HYPOTHESIS H-03):** OrderBridge sits *after* the storefront and *across* couriers. It is valuable only if it makes the next action obvious and the money provable.

## 2. Customer profile and personas

**Target customer (DOCUMENTED HYPOTHESIS H-04):** Egypt-based online merchant, ~50–1,000 orders/month per pilot merchant, 2–10 staff, at least one courier with COD, storefront on WooCommerce or manual/CSV order flow. Volume range is from CLAUDE.md §1 and is **not market evidence**.

| Persona | Role enum | Goals | Frustrations (hypothesis) |
|---|---|---|---|
| Merchant owner ("Nour") | `OWNER` | Know cash is right; see where operations leak; control access | Discovers short COD payments weeks later; cannot see who handled a complaint |
| Operations manager ("Karim") | `OPERATIONS_MANAGER` | Clear queue of failed/stuck shipments; fair workload; SLA | Copies tracking numbers between tabs; no single prioritized list |
| Support agent ("Mariam") | `SUPPORT_AGENT` | Resolve assigned cases quickly with full context | Has to ask colleagues for order history; no notes trail |
| Finance ("Hany") | `FINANCE` | Reconcile courier statements line-by-line; approve with evidence | Statement formats change; duplicates; partial payouts; no audit trail |
| Read-only stakeholder | `VIEWER` | Monitor without risk of changing data | — |

All names are fictional.

## 3. Jobs to be done (JTBD)

| ID | When… | I want to… | So that… | Primary module |
|---|---|---|---|---|
| JTBD-1 | a shipment fails, stalls or is returned | see it in a ranked queue with an owner and due time | no customer problem is silently forgotten | exception-center |
| JTBD-2 | I pick up a case | see the order, shipment events, notes and money on one timeline | I can act without asking anyone | orders/shipments |
| JTBD-3 | a customer returns some items | record what came back, its condition and the decision | stock, refund decision and history are consistent | returns |
| JTBD-4 | a courier statement arrives | import it and see which parcels are matched, short, over, missing or duplicated | I can claim the difference or approve with evidence | cod |
| JTBD-5 | I approve a reconciliation | have my approval recorded immutably with the evidence | the business can prove what was decided and by whom | cod/audit |
| JTBD-6 | I add staff | give them only the access they need | customer data and money are protected | identity/workspaces |

## 4. Value proposition

*For Egyptian online merchants who ship COD orders through couriers, OrderBridge is the operations layer that turns delivery problems, returns and courier settlements into an owned, prioritized queue with a provable money trail — without replacing the storefront or the courier.* (DOCUMENTED HYPOTHESIS H-05 — to be tested in [16](16_VALIDATION_INTERVIEW_GUIDE.md).)

## 5. Strongest reasons NOT to build (and mitigations)

| # | Reason not to build | Severity | Mitigation / falsification test |
|---|---|---|---|
| N-1 | Merchants may tolerate the pain; spreadsheets are "good enough" and free | High | Interview guide asks for *last concrete incident* and *time spent*; continue past M3 only if ≥ 3 of 5 merchants report a concrete, recurring exception or COD reconciliation incident in the last 30 days (validation gate in §9, DR-015) |
| N-2 | Couriers or store builders may add exceptions + COD reconciliation to free dashboards | High | Stay carrier-neutral; value is cross-carrier and decision/audit trail; monitor R-003 |
| N-3 | Courier data access is not guaranteed (no API, no sandbox, statement formats change) | High | CSV-first (ADR-0007); mapping profiles; Bosta adapter marked SIMULATED until authorized access |
| N-4 | Financial errors destroy trust faster than features build it | High | Integer money, NEEDS_REVIEW default, immutable approvals, ≥12 financial edge-case tests ([10](10_TEST_STRATEGY.md)) |
| N-5 | Handling customer PII creates legal obligations (Law 151/2020) the project cannot yet assess | High | Fictional data only until counsel review (DR-014); minimization; masking; no compliance claims |
| N-6 | Solo/small team; scope across 5 workflows is large | Medium | Milestones M2–M6 each ship one vertical slice; change-request control; M7 hardening before any pilot |
| N-7 | Willingness to pay unknown; price sensitivity of SMBs | Medium | Pricing kept as NONVALIDATED hypothesis; ask in interviews only after problem validation |

## 6. Scope summary

Detailed MVP / V1.1 / V2 table with priority, dependencies and acceptance tests is in [02_REQUIREMENTS.md §2](02_REQUIREMENTS.md#2-release-scope-table-mvp--v11--v2).

**MVP (M1–M8) — in scope**
- Workspace tenancy, auth, five roles, audit (M1).
- Manual + CSV order ingestion, order list/detail/timeline (M2).
- Shipments and provider-independent events via CSV, exception detection, Action Center with SLA (M3).
- Returns/exchanges lifecycle with refund **decision** only (M4).
- COD statement import, matching, settlement status, review/approval (M5).
- WooCommerce integration: authenticated webhooks, inbox, backfill sync, retry worker, failed-job console (M6).
- Hardening, accessibility, performance, recovery (M7); fictional demo and pilot preparation (M8).

**Non-goals (MVP)** — from CLAUDE.md §1 and §3, require an approved change request (template H, [reference/10](reference/10_REPORT_AND_REVIEW_TEMPLATES.md)):
- Storefront, checkout, ERP, full inventory, accounting/legal ledger, tax filing.
- Payment processing, bank refunds, money transfers, payouts — **a refund decision is never a payment**.
- Acting as a carrier, booking real courier pickups, sending customer messages (no customer-contact bot).
- Shopify (V2), native mobile apps, generic workflow builder, paid AI services, microservices, Kafka/Kubernetes.
- Live Bosta integration without authorized merchant credentials and provider testing.
- Photo/file attachments on returns (DR-008 proposes omission from MVP).

## 7. Assumptions register (summary)

Full list with owners in [18_DECISION_REGISTER.md](18_DECISION_REGISTER.md); risks in [12_RISK_REGISTER.md](12_RISK_REGISTER.md).

| ID | Assumption | Tag | How validated |
|---|---|---|---|
| H-01 | COD is material for target merchants | DOCUMENTED HYPOTHESIS | Interviews Q-B3, Q-D1 |
| H-02 | Gaps in §1 table are frequent and costly | DOCUMENTED HYPOTHESIS | Interviews section C/D; pilot KPI baseline |
| H-03 | Merchants prefer an exception layer over a new OMS | DOCUMENTED HYPOTHESIS | Interviews section E |
| H-04 | 50–1,000 orders/month, 2–10 staff | DOCUMENTED HYPOTHESIS (from CLAUDE.md) | Screener |
| H-05 | Value proposition resonates | DOCUMENTED HYPOTHESIS | Interviews section E |
| H-06 | Couriers provide statements as CSV/XLSX export | DOCUMENTED HYPOTHESIS | Collect 2–3 anonymized statement *templates* (headers only) from authorized merchants (RS-05) |
| H-07 | WooCommerce webhook signature = base64 HMAC-SHA256 of raw body | RESEARCH-VALIDATED (trunk source, 2026-11-08) — must be re-checked on pilot store version | INT-WOO-V01 |
| H-08 | Bosta exposes webhooks/API usable for status sync | UNKNOWN | RS-01 + authorized sandbox |
| H-09 | Merchant currency is EGP only for MVP | DOCUMENTED HYPOTHESIS | DR-004 |
| H-10 | Business day and SLA computed in Africa/Cairo by default | DOCUMENTED HYPOTHESIS | DR-005 |

## 8. Pricing and deployment hypotheses — **NONVALIDATED**

Nothing in this section is a price, offer or commitment. It exists only so interviews can test willingness to pay.

| Hypothesis | Statement | Status |
|---|---|---|
| P-1 | A per-workspace monthly subscription with an order-volume band is easier to understand than per-order fees | NONVALIDATED |
| P-2 | Reference points merchants may compare against: store builder per-order fees and inventory SaaS tiers seen on public pages (see [15](15_COMPETITOR_RESEARCH.md) RL-08, RL-09, date-bound) | NONVALIDATED — not a benchmark |
| P-3 | Willingness to pay correlates with monthly COD value reconciled, not order count | NONVALIDATED |
| D-1 | Single-region hosted SaaS; data-residency requirements unknown under Law 151/2020 | UNKNOWN — counsel (RS-04, DR-014) |
| D-2 | No on-premise offering | DOCUMENTED HYPOTHESIS |

No EGP or USD price is proposed in M0.

## 9. Success metrics (KPIs)

All KPIs: **timestamps stored in UTC; reporting windows computed in the workspace timezone (default `Africa/Cairo`)**. A KPI is *not reportable* for a window if its data-quality precondition fails — the dashboard shows "insufficient data", never a guessed number.

| ID | KPI | Numerator | Denominator | Exclusions | Window | Data-quality precondition | Target (hypothesis) |
|---|---|---|---|---|---|---|---|
| KPI-01 | Exception SLA attainment | Exceptions reaching `RESOLVED` with `resolved_at ≤ sla_due_at` | Exceptions reaching `RESOLVED` in window | Exceptions resolved as `FALSE_POSITIVE`; exceptions created by test/demo data | Calendar week (Sat–Fri, configurable) | Every counted exception has `sla_due_at` set; clock source = server UTC | ≥ 80% after 4 pilot weeks |
| KPI-02 | Median time to first action | Median of (`first_action_at − created_at`) | — (median over exceptions with first action in window) | Snoozed time is **not** subtracted (reported separately) | Calendar week | `first_action_at` derived from exception_actions, not edited | Baseline in pilot week 1; target −30% by week 4 |
| KPI-03 | Unowned exception backlog | Exceptions in `OPEN` (no assignee) older than 4 business hours at snapshot | Exceptions in non-terminal states at snapshot | Snoozed until future | Daily snapshot 18:00 local | Snapshot job succeeded | ≤ 10% |
| KPI-04 | COD discrepancy explanation rate | Statement lines in a finalized batch with matching status `MATCHED` **or** with a review decision carrying a reason code | All statement lines in finalized batches | Lines from batches marked `DISCARDED` | Calendar month | Batch reached `FINALIZED`; currency = EGP for all lines | 100% (every line explained) — this is a correctness invariant, not a growth metric |
| KPI-05 | Unexplained COD variance (EGP) | Σ over shipments with a line in `NEEDS_REVIEW` older than 14 days of \|Σ actual − expected\| in piasters, over that shipment's lines of the month (a line without a shipment counts alone; amended 2026-11-18, K-1, DR-056) | — (absolute amount; also shown as % of Σ expected for the month, once per shipment) | Lines with open carrier dispute flag; duplicate and rejected lines | Calendar month | Fee agreement configured for the carrier | Trend down; no target until baseline |
| KPI-06 | Reconciliation cycle time | Median (`cod_statements.finalized_at − cod_statements.created_at`) | — | Discarded batches | Calendar month | — | Baseline only |
| KPI-07 | Return case cycle time | Median (`closed_at − created_at`) for returns | — | Cancelled returns | Calendar month | — | Baseline only |
| KPI-08 | Weekly active operators | Distinct users with ≥ 1 mutating action in week | Users with active membership | `VIEWER` role; demo users | Calendar week | Audit log complete | Pilot engagement signal; no target |

**Validation gate before building past M3 (DOCUMENTED HYPOTHESIS, proposed in DR-015):** at least 3 of 5 interviewed merchants describe a concrete, recurring exception or COD reconciliation incident in the last 30 days.

## 10. Release and claim policy

- Status words: PLANNED / IMPLEMENTED / TESTED / DONE / PARTIAL / BLOCKED / FAILED / NOT RUN / DEFERRED ([19_QUALITY_RUBRIC.md](19_QUALITY_RUBRIC.md)).
- No screenshots, pilot results, interview quotes, benchmarks or compliance claims exist in M0. Any such artifact must be produced from a running build or real session and cited.
- Demo uses fictional data only; live production requires separate written approval (CLAUDE.md §1).
