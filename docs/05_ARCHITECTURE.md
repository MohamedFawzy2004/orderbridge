# 05 — Architecture

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — no code exists |
| Date | 2026-11-08 |
| Decisions | [ADR-0001](decisions/ADR-0001-modular-monolith.md) … [ADR-0008](decisions/ADR-0008-i18n-rtl.md) |
| Related | [06_DATABASE_ERD.md](06_DATABASE_ERD.md), [07_API_CONTRACTS.md](07_API_CONTRACTS.md), [08_INTEGRATIONS.md](08_INTEGRATIONS.md), [09_SECURITY_THREAT_MODEL.md](09_SECURITY_THREAT_MODEL.md), [11_DEPLOYMENT.md](11_DEPLOYMENT.md) |

## 1. Architectural drivers

| Driver | Source | Consequence |
|---|---|---|
| Correctness of money and state over throughput | CLAUDE.md §6–§7 | Single relational DB with constraints; transactional outbox |
| Small team, 50–1,000 orders/month per merchant | CLAUDE.md §1 (hypothesis) | Modular monolith, one deployable API + one worker process (ADR-0001) |
| Tenant isolation | CLAUDE.md §5 | Workspace scoping in every query path; repository layer requires `workspaceId` |
| Unreliable external providers | reference/09 §D | Inbox/outbox, idempotent consumers, retries with backoff, DLQ (ADR-0002) |
| Approved stack | CLAUDE.md §4 | React/Vite/TS, Express 5/TS, Zod, PostgreSQL + Prisma |

## 2. C4 — Level 1: System context

```mermaid
flowchart LR
    staff["Merchant staff<br/>(OWNER, OPS, SUPPORT, FINANCE, VIEWER)"]
    ob["OrderBridge<br/>(SaaS, modular monolith)"]
    woo["WooCommerce store<br/>(merchant-operated)"]
    carrier["Courier<br/>(CSV export today, adapter later)"]
    email["Transactional email provider<br/>(DR-018, not chosen)"]
    staff -- "HTTPS browser" --> ob
    woo -- "Signed webhooks" --> ob
    ob -- "REST API pull (backfill)" --> woo
    staff -- "uploads carrier status and COD statement CSV" --> ob
    carrier -. "future adapter (SIMULATED in MVP)" .-> ob
    ob -- "invitation / reset emails" --> email
```

Out of context in MVP: payment providers, banks, Shopify, customer messaging, any carrier booking API.

## 3. C4 — Level 2: Containers

```mermaid
flowchart TB
    subgraph client["Browser"]
        web["Web app<br/>React + TypeScript + Vite<br/>TanStack Query, Tailwind, Radix/shadcn"]
    end
    subgraph server["Application host (single region)"]
        api["API process<br/>Node.js + Express 5 + TypeScript<br/>Zod validation, session auth"]
        worker["Worker process<br/>same codebase, jobs runner<br/>outbox relay, inbox processor, schedulers"]
    end
    db[("PostgreSQL<br/>OLTP data, sessions, jobs, inbox, outbox, audit")]
    files[("Private file storage<br/>import files (90-day retention)")]
    web -- "JSON over HTTPS, cookie session" --> api
    api -- "SQL (app role)" --> db
    worker -- "SQL (worker role)" --> db
    api -- "write/read import files" --> files
    worker -- "read import files" --> files
    ext["WooCommerce"] -- "webhook HTTPS" --> api
    worker -- "REST pull" --> ext
```

Notes:
- **One codebase, two entrypoints** (`api`, `worker`). Both use the same domain modules; the worker never exposes HTTP except health.
- **No Redis, no message broker** in MVP (ADR-0002). Jobs are rows claimed with `FOR UPDATE SKIP LOCKED`.
- **Sessions in PostgreSQL** (ADR-0003).
- File storage for imports: local volume in dev; object storage with private access in staging (DR-018). Files are deleted after parsing retention.

## 4. C4 — Level 3: Components (API / worker)

```mermaid
flowchart LR
    subgraph http["HTTP layer"]
        mw["Middleware: request ID, security headers,<br/>CSRF/Origin, session, rate limit, body caps"]
        routes["Route handlers per module<br/>(Zod schemas from packages/contracts)"]
    end
    subgraph domain["Domain modules"]
        identity
        workspaces
        customers
        orders
        shipments
        exc["exception-center"]
        returns
        cod
        integrations
        jobs
        audit
        reporting
    end
    subgraph infra["Infrastructure"]
        repo["Repositories (Prisma + raw SQL)<br/>require workspaceId"]
        outbox["Outbox writer"]
        crypto["Secret encryption (app key)"]
        clock["Clock + business calendar"]
    end
    mw --> routes --> domain
    domain --> repo
    domain --> outbox
    integrations --> crypto
    exc --> clock
```

### 4.1 Module responsibilities and boundaries

| Module | Owns tables | Public API (in-process) | May call | Never |
|---|---|---|---|---|
| identity | users, sessions, password_resets, mfa_factors | authenticate, requireSession | audit | read business data |
| workspaces | workspaces, memberships, invitations, business_calendars, sla_policies | authorize(user, ws, permission, resource) | identity, audit | — |
| customers | customers | upsert, mask/reveal | audit | merge automatically |
| orders | orders, order_items, order_status_history, order_revisions, import_batches, import_rows, mapping_profiles | commands per §6.1 | customers, audit, outbox; shipments **public command** to cancel not-yet-handed-over shipments inside O8's transaction | change shipment state directly |
| shipments | carrier_accounts, shipments, shipment_events, status_mappings | applyEvent, create/link | orders (read), audit, outbox | change order commercial state directly (emits events instead) |
| exception-center | exceptions, exception_actions | open/assign/transition, rules | all modules **read-only** via public queries; audit, outbox | mutate other aggregates |
| returns | returns, return_items, return_resolutions, return_events, return_policies | commands per §6.4 | orders (read + lock order_items), audit, outbox | move money |
| cod | fee_agreements, cod_statements, cod_statement_lines, reconciliation_runs, cod_allocations, cod_adjustments, cod_review_events | import, match, review | shipments (read), audit, outbox | FX conversion, payments |
| integrations | integrations, integration_secrets, webhook_inbox, sync_cursors | receive webhook, sync | orders/shipments commands, jobs | trust payload tenant IDs |
| jobs | jobs, outbox_events, processed_events, idempotency_keys | enqueue, claim, complete, fail; outbox relay; idempotent request store | — | run business logic itself |
| audit | audit_events, notes | record, query; append-only notes on orders/exceptions/returns (FR-017) | — | update/delete |
| reporting | (read models / SQL views) | KPI queries | read-only | write |

Boundary enforcement: ESLint import rules (`no-restricted-imports` per module path) + architecture test in CI (NFR-016).

## 5. Data-flow diagram with trust boundaries

```mermaid
flowchart LR
    subgraph TB1["TB-1 Internet / browser (untrusted)"]
        user["Staff browser"]
    end
    subgraph TB2["TB-2 External providers (semi-trusted, authenticated)"]
        woo["WooCommerce"]
    end
    subgraph TB3["TB-3 Application zone"]
        api["API"]
        worker["Worker"]
    end
    subgraph TB4["TB-4 Data zone"]
        db[("PostgreSQL")]
        fs[("Import files")]
    end
    subgraph TB5["TB-5 Secrets"]
        sec["Env / secret manager<br/>DB creds, app encryption key, session secret"]
    end
    subgraph TB6["TB-6 Operator-supplied files (untrusted content)"]
        csv["Order / carrier / COD CSV"]
    end
    user -- "DF-1 HTTPS + session cookie + CSRF" --> api
    csv -- "DF-2 upload ≤ 5 MB" --> api
    woo -- "DF-3 webhook, HMAC signature" --> api
    worker -- "DF-4 REST pull, Basic auth over HTTPS" --> woo
    api -- "DF-5 SQL app role" --> db
    worker -- "DF-6 SQL worker role" --> db
    api -- "DF-7 file write" --> fs
    sec -- "DF-8 runtime injection" --> api
    sec -- "DF-8" --> worker
    api -- "DF-9 CSV export download" --> user
```

Trust boundaries TB-1…TB-6 and data flows DF-1…DF-9 are analysed with STRIDE in [09_SECURITY_THREAT_MODEL.md](09_SECURITY_THREAT_MODEL.md). A seventh boundary, **TB-7 demo/staging ↔ production**, is environmental (separate databases, keys, domains — [11](11_DEPLOYMENT.md)).

## 6. Command, inbox and outbox flow

```mermaid
sequenceDiagram
    autonumber
    participant P as WooCommerce
    participant A as API (webhook route)
    participant D as PostgreSQL
    participant W as Worker
    P->>A: POST /api/v1/webhooks/woocommerce/{integrationPublicId} (raw body, signature)
    A->>A: byte cap, resolve integration by path id, verify HMAC (constant time)
    alt invalid
        A-->>P: 401 (no body detail)
    else valid
        A->>D: BEGIN, INSERT webhook_inbox (dedup key) ON CONFLICT DO NOTHING, INSERT jobs (process_inbox), COMMIT
        A-->>P: 200
    end
    W->>D: claim job FOR UPDATE SKIP LOCKED (lease)
    W->>D: BEGIN, normalize, lock target aggregate, check legal transition + effect key, write state/history/audit/outbox, mark inbox processed, COMMIT
    W->>D: outbox relay claims events, dispatches in-process handlers (exception rules, read models)
    Note over W,D: transient error → retry with exponential backoff + jitter<br/>permanent/unknown → quarantine (DLQ), operator-visible
```

- Outbox events are consumed **in-process** by the worker (no broker). Consumers are idempotent by `(consumer_name, event_id)` stored in `processed_events`.
- Command path from the browser follows the same transaction shape: validate → authorize → lock/version → state → history → audit → outbox → commit → respond.

## 7. Deployment topology (proposed)

| Environment | Purpose | Data | Topology | Status |
|---|---|---|---|---|
| `local` | Development | Fictional seed | Docker Compose: postgres, api, worker, web (Vite dev server) | PLANNED (M1) |
| `ci` | Automated tests | Ephemeral fictional | GitHub Actions services: postgres; Playwright browsers | PLANNED (M1) — not created in M0 |
| `staging` | Production-like verification, restore drills | Fictional only | Single container host or PaaS; managed PostgreSQL; private storage | PLANNED (M7) — host not chosen (DR-018) |
| `demo` | Public fictional demo | Fictional only, resettable | Separate DB, keys, domain; outbound integrations disabled | PLANNED (M8) |
| `production` | Real merchants | Real | **Not planned** until separate owner approval (CLAUDE.md §1) | BLOCKED |

## 8. Proposed repository layout

```text
/
├─ apps/
│  ├─ web/                 # React + Vite SPA (routes, features per module, design system components)
│  └─ api/                 # Express 5 app + worker entrypoint
│     └─ src/
│        ├─ http/          # middleware, error mapper (RFC 9457), route registration
│        ├─ modules/       # identity, workspaces, customers, orders, shipments,
│        │                 # exception-center, returns, cod, integrations, jobs, audit, reporting
│        ├─ infra/         # db client, repositories base, crypto, clock, logger
│        ├─ worker.ts      # job runner entrypoint
│        └─ server.ts      # HTTP entrypoint
├─ packages/
│  └─ contracts/           # Zod schemas + TS types shared by web and api; OpenAPI generation source
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/          # Prisma migrations + raw SQL for constraints/triggers (ADR-0006)
│  └─ seed/                # fictional seed generators (deterministic)
├─ e2e/                    # Playwright specs, fixtures, axe checks
├─ scripts/                # dev tooling: fixture generation, restore drill, doc checks
└─ docs/
```

Monorepo tool: npm workspaces (no extra build orchestrator in MVP — boring default; revisit only with evidence).

## 9. Cross-cutting decisions

| Concern | Decision | Reference |
|---|---|---|
| Validation | Zod at HTTP boundary (shared contracts) + DB constraints for invariants | ADR-0006 |
| Errors | RFC 9457 `application/problem+json`, stable `code` extension | [07](07_API_CONTRACTS.md) §3 |
| IDs | UUIDv7 primary keys (time-ordered, non-guessable enough with authz); human order numbers per workspace | [06](06_DATABASE_ERD.md) |
| Time | `timestamptz` UTC; IANA tz in presentation; injected clock for tests | [02](02_REQUIREMENTS.md) §7.5 |
| Money | `bigint` minor units + currency | ADR-0004 |
| Logging | JSON, request ID, hashed workspace ID, redaction allowlist | SEC-020 |
| Config | 12-factor env vars validated by Zod at boot; app refuses to start on invalid config | SEC-024 |
| i18n | ICU message keys; logical CSS; `dir` attribute | ADR-0008 |

## 10. Why not microservices, Redis, Kafka, Kubernetes (summary)

Expected load (≤ ~1,000 orders/month per merchant, few pilot merchants — hypothesis) is orders of magnitude below what a single PostgreSQL instance handles. Each extra distributed component adds failure modes (dual writes, broker outages, schema drift) that directly threaten the money and state invariants this product exists to protect, and adds cost for a small team. Full alternatives analysis in [ADR-0001](decisions/ADR-0001-modular-monolith.md) and [ADR-0002](decisions/ADR-0002-postgres-jobs-outbox.md). Revisit triggers: sustained job latency > 1 min at p95 under real load, DB CPU > 70% sustained, or a measured need for independent scaling.

## 11. As built through M3 (2026-11-10)

Status of this section: **IMPLEMENTED LOCALLY** on `feature/m3-shipments-exceptions`, not deployed. Evidence: [M3_REPORT.md](milestones/M3_REPORT.md).

### 11.1 Modules added in M3

| Module | Path | Owns | Talks to others through |
|---|---|---|---|
| shipments | `apps/api/src/modules/shipments` | carrier accounts, versioned status mappings, shipments, shipment events (FR-021 decision), carrier-status CSV import, re-evaluation job | order cascade O8 inside the shipment transaction (shipment row locks, then order); outbox events `shipment.*` |
| exceptions | `apps/api/src/modules/exceptions` | rule catalogue and incident keys, lifecycle E1–E11, snooze/notes/escalate, business calendar and SLA engine, Action Center query, bulk commands, sweeps | consumes outbox events (rules consumer); reads orders/shipments by id inside its own transaction |
| jobs | `apps/api/src/modules/jobs` | durable `jobs` table: enqueue with idempotency key, claim with lease (`FOR UPDATE SKIP LOCKED`), complete/fail with owner check, exponential backoff → `DEAD` | — |

The **worker runtime** (`apps/api/src/worker/runtime.ts`) sits outside the modules because it composes jobs, shipments and exceptions; modules never import it. It runs either as its own process (`npm run start:worker`, `src/worker.ts`) or inside the API process when `WORKER_IN_PROCESS=true`. Config validation refuses in-process mode in staging/production (`config.ts`); it is for local development and the Playwright suite only.

### 11.2 One worker tick

```mermaid
sequenceDiagram
    autonumber
    participant W as Worker tick
    participant D as PostgreSQL
    W->>D: relay transaction: lock up to relayBatch unpublished outbox rows (oldest first, FOR UPDATE SKIP LOCKED)
    W->>D: one set-based INSERT of an outbox.deliver job per consumer and event (ON CONFLICT DO NOTHING)
    W->>D: mark the outbox rows published and commit
    W->>D: claim up to jobsPerTick jobs (lease)
    loop each job
        W->>D: one transaction: consumer effect plus a processed_events row (ON CONFLICT DO NOTHING)
        W->>D: complete job (only if still the lease owner) or fail with backoff
    end
    W->>D: sweeps when due: SLA breach (60 s), follow-up (60 s), stuck shipments (5 min), auto-close (5 min)
```

- Delivery job idempotency key is `${consumer}:${eventId}` (DR-039); a repeated delivery is a no-op through `processed_events`.
- The relay is set-based (one insert per batch). The first version made two round trips per (event, consumer) and its transaction expired at Prisma's 5 s default under the M3 scale fixture; fixed in commit `3d26ad4`. The relay transaction now has explicit limits (wait 10 s, run 60 s) matching the worker statement timeout.
- Database timeouts per role (DR-042): API statement 15 s, lock 5 s, idle-in-transaction 30 s; worker 60 s, 10 s, 60 s.
- Only one consumer exists in M3 (exception rules). Read models and webhook inbox processing are later milestones (M6 for WooCommerce); no provider is called by the worker.

### 11.3 Deviations from the M0 baseline

- No webhook route exists yet (M6). Carrier statuses enter through manual shipment commands and the carrier-status CSV import only (ADR-0007, DR-010).
- The exception-center module is named `exceptions` in code.
- `reporting` and `integrations` modules do not exist yet.

## 12. As built in M4 (2026-11-11)

Status: **IMPLEMENTED LOCALLY** on `feature/m4-returns`, not deployed. Evidence: [M4_REPORT.md](milestones/M4_REPORT.md).

| Module | Path | Owns | Talks to others through |
|---|---|---|---|
| returns | `apps/api/src/modules/returns` | return policy, returns and items, quantity caps (DB-04), review/receipt/inspection commands, resolution revisions (decisions only), return history and notes, `RT-n` numbers | reads orders, order items and shipments inside its own transaction (row locks on order items, the order and a linked shipment); writes `return.*` outbox events; consumes `shipment.status_changed` (consumer `returns.shipment_progress`) to move a return to `RETURN_IN_TRANSIT`; opens/clears `RETURN_OVERDUE` through the exceptions store |

- `state.ts` holds the pure rules (allowed commands per role and status, delivery basis, window, discount split, refund cap in integer piasters); `service.ts` locks rows and applies them in one transaction with the history row, the audit event and the outbox event.
- The worker has a second consumer (`returns.shipment_progress`) and a fifth sweep (`return_overdue`, every 15 min). The return consumer never changes a shipment; it only reads the shipment's new status.
- Orders read returns for the timeline (`RETURN` entries) and for the O13 guard (no manual close while a return is open). Shipment status is never changed by a return.
- No COD or payment code is called. `return.resolution_recorded` carries `moneyMoved: false` and the amounts for a future M5 consumer; no consumer exists yet.
