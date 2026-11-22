# Diagrams — architecture, security and workflows

| | |
|---|---|
| Date | 2026-11-22, Africa/Cairo |
| What | One place to find every diagram. Most live next to the text that explains them. The two in this file (§2, §3) were added in M8 and drawn from the code at `feature/m8-completion` |
| Format | Mermaid, rendered by GitHub. Each was checked with a Mermaid validator before commit |

## 1. Index

| Area | Diagram | Where |
|---|---|---|
| Architecture | C4 level 1: system context | [05 §2](../05_ARCHITECTURE.md#2-c4--level-1-system-context) |
| Architecture | C4 level 2: containers (web, API, worker, PostgreSQL) | [05 §3](../05_ARCHITECTURE.md#3-c4--level-2-containers) |
| Architecture | C4 level 3: modules of the modular monolith | [05 §4](../05_ARCHITECTURE.md#4-c4--level-3-components-api--worker) |
| Security | Data flow with trust boundaries TB-1…TB-7 | [05 §5](../05_ARCHITECTURE.md#5-data-flow-diagram-with-trust-boundaries) |
| Security | Request pipeline: every check before a handler runs | [§2 below](#2-security-the-request-pipeline) |
| Reliability | Command, inbox and outbox flow | [05 §6](../05_ARCHITECTURE.md#6-command-inbox-and-outbox-flow) |
| Reliability | One worker tick (jobs, outbox relay, SLA sweep) | [05 §11.2](../05_ARCHITECTURE.md#112-one-worker-tick) |
| Data | Entity-relationship diagram | [06 §3](../06_DATABASE_ERD.md#3-erd) |
| Workflow | Order commercial status | [02 §6.1](../02_REQUIREMENTS.md#61-order-commercial-status) |
| Workflow | Shipment logistics status | [02 §6.2](../02_REQUIREMENTS.md#62-shipment-logistics-status) |
| Workflow | Exception workflow | [02 §6.3](../02_REQUIREMENTS.md#63-exception-workflow) |
| Workflow | Return and exchange workflow | [02 §6.4](../02_REQUIREMENTS.md#64-return--exchange-workflow) |
| Workflow | COD line matching status, batch review status | [02 §6.5.2](../02_REQUIREMENTS.md#652-line-matching-status), [02 §6.5.4](../02_REQUIREMENTS.md#654-review-status-per-batch) |
| Workflow | Journey A across the separate tracks | [§3 below](#3-workflow-journey-a-across-the-separate-state-machines) |
| UX | Information architecture | [04 §2](../04_UX_SPECIFICATION.md#2-information-architecture) |
| UX | User journeys | [04 §5](../04_UX_SPECIFICATION.md#5-user-journeys) |
| Plan | Milestone roadmap | [17](../17_MILESTONE_ROADMAP.md) |

## 2. Security: the request pipeline

Drawn from `apps/api/src/app.ts` and `apps/api/src/http/pipeline.ts` (`mountRoutes`, `runRoute`). Every `/api/v1` route goes through these steps in this order. Provider webhooks use their own router, mounted before the JSON parser and the session loader. They read the exact bytes for the signature check and never read cookies.

```mermaid
flowchart TD
  R[Request to /api/v1] --> L{Global rate limit<br/>per IP and per user}
  L -- over --> E429[429]
  L --> W{Webhook route?}
  W -- yes --> SIG{Raw body:<br/>signature check,<br/>constant time}
  SIG -- bad --> E401w[401, logged without the body]
  SIG -- ok --> INBOX[Persist to inbox,<br/>then 2xx, worker applies it]
  W -- no --> J[JSON only, 256 KB cap,<br/>session loaded from cookie]
  J --> D{Demo mode and<br/>route on the DR-058 list?}
  D -- yes --> E403d[403 DEMO_RESTRICTED<br/>nothing read or changed]
  D -- no --> O{Unsafe method:<br/>Origin allowed?}
  O -- no --> E403o[403]
  O --> A{Route needs a session?}
  A -- no session --> E401[401]
  A --> C{CSRF token matches<br/>this session?}
  C -- no --> E403c[403 CSRF_FAILED]
  C --> M{Workspace route:<br/>active membership?}
  M -- not a member --> E404[404, not revealed]
  M --> P{Role reaches the<br/>route's permission?}
  P -- no --> E403p[403]
  P --> V{Body and query<br/>match the Zod schema?<br/>Unknown fields refused}
  V -- no --> E422[422 with field pointers]
  V --> S{Step-up needed?<br/>recent MFA for privileged acts}
  S -- missing --> E401s[401 MFA_REQUIRED]
  S --> I{Idempotency-Key claim<br/>scoped to workspace and user}
  I -- replay --> REPLAY[Stored response returned,<br/>no second effect]
  I --> H[Handler: record-level scope check,<br/>DB transaction with locks or version,<br/>audit row and outbox event in the same transaction]
  H --> OK[2xx]
```

What the diagram does not show: security headers, request IDs and log redaction apply to every response; the PostgreSQL-backed limits for sign-in, contact reveal and export sit on their own routes; and database triggers and roles refuse some changes even if a handler is wrong (DB-01…DB-13, doc 06). Tests: T-033 (permission matrix over the route inventory), T-034 (BOLA sweep), T-022 and T-026 (webhooks), and the demo restriction tests (T-072).

## 3. Workflow: Journey A across the separate state machines

One order, five tracks. Each track keeps its own status and source of truth (CLAUDE.md §6). This is the path that `e2e/journey-m7.e2e.ts` drives in the browser. The COD rows come from `cod.int.test.ts`.

```mermaid
sequenceDiagram
  autonumber
  participant Store as Storefront or CSV
  participant Ord as Order (commercial)
  participant Shp as Shipment (logistics)
  participant Exc as Exception (workflow)
  participant COD as COD (reconciliation)
  Store->>Ord: order created → CONFIRMED
  Ord->>Shp: shipment created with tracking → CREATED
  Note over Shp: carrier events arrive out of order or twice:<br/>deduplicated, illegal moves held for review
  Shp->>Shp: PICKED_UP → IN_TRANSIT → DELIVERY_FAILED
  Shp-->>Exc: rule opens "failed delivery" issue (S2, SLA clock starts)
  Exc->>Exc: OPEN → ASSIGNED → IN_PROGRESS (owner, note)
  Shp->>Shp: OUT_FOR_DELIVERY → DELIVERED
  Exc->>Exc: RESOLVED with resolution and note → CLOSED
  Note over Ord: order status is not overwritten<br/>by logistics events
  COD->>COD: courier statement imported (preview, then commit)
  COD->>COD: line matched only if identity, currency, fee terms<br/>and amount all agree, otherwise NEEDS_REVIEW
  COD->>COD: SUBMIT (importer) → APPROVE (another FINANCE or OWNER) → FINALIZE
  Note over COD: a later refund decision creates a draft adjustment,<br/>the finalized statement is never edited
```
