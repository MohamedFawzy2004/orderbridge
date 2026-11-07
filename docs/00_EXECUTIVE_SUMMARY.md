# 00 — Executive Summary (M0)

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (owner, 2026-11-08) — M0 planning complete; M1 not yet authorized. No application code exists. |
| Date | 2026-11-08 |

**What:** OrderBridge (working codename, trademark not cleared) is an Egypt-first operations layer for small/medium online merchants. It turns delivery problems, returns and courier cash-on-delivery (COD) settlements into an owned, prioritized queue with a provable money trail. It does not replace the storefront, the courier, or accounting.

**Why (hypothesis, not yet validated):** merchants lose time and money in the gaps between storefront, courier portal and spreadsheets — failed deliveries without an owner, returns without a record, and courier remittances nobody checks line by line. See [01_PRODUCT_PRD.md](01_PRODUCT_PRD.md).

**How:**
- One product question drives the design: *what went wrong, who is responsible, what happens next, how do we know it is resolved?*
- Default screen is the **Action Center**, a deterministic, SLA-ranked queue ([04](04_UX_SPECIFICATION.md)).
- **Five separate state machines** (order, shipment, exception, return, reconciliation with three dimensions) prevent one source overwriting another's facts ([02 §6](02_REQUIREMENTS.md#6-state-machines)).
- Money in integer piasters; anything ambiguous goes to **NEEDS_REVIEW**, never to MATCHED ([02 §7](02_REQUIREMENTS.md#7-money-and-time-semantics)).
- Modular monolith: React/Vite, Express 5, PostgreSQL + Prisma, PostgreSQL-backed jobs/outbox/inbox; no microservices, Redis or Kafka ([05](05_ARCHITECTURE.md), ADR-0001…0008).
- WooCommerce first (signed webhooks + backfill). Couriers through CSV; the Bosta adapter is **simulated** because its documentation could not be read and no authorized access exists ([08](08_INTEGRATIONS.md)).

**Plan:** M1 foundation → M2 orders → M3 shipments/exceptions → validation gate → M4 returns → M5 COD → M6 WooCommerce → M7 hardening → M8 fictional demo. Estimated 86–152 person-days — a hypothesis ([17](17_MILESTONE_ROADMAP.md)).

**Biggest risks:** the problem may not hurt enough (R-001), financial logic errors (R-002), and unresolved privacy-law obligations for real customer data (R-008). Real-data pilots are blocked until counsel review ([12](12_RISK_REGISTER.md)).

**Decisions needed from the owner:** 23 proposed decisions ([18](18_DECISION_REGISTER.md)). The most urgent for M1 are DR-002, DR-003, DR-017, DR-019 and DR-022.

**Evidence status:** interviews NOT CONDUCTED; tests, builds, scans, benchmarks and screenshots NOT RUN (none can exist in M0). Full report: [milestones/M0_REPORT.md](milestones/M0_REPORT.md).
