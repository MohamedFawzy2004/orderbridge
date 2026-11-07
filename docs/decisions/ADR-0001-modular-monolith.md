# ADR-0001: Modular monolith instead of microservices

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: whole system; NFR-016, CLAUDE.md §3–§4

## Context
OrderBridge must protect money and state invariants across orders, shipments, exceptions, returns and COD reconciliation. Expected load is small (hypothesis: 50–1,000 orders/month per merchant, few pilot merchants). The team is small. CLAUDE.md forbids microservices/Kafka/Kubernetes in MVP without a change request.

## Alternatives
1. **Modular monolith** (one codebase, API + worker processes, one PostgreSQL): simple transactions across modules, one deploy, cheap. Risk: modules erode into a "big ball of mud" without enforcement.
2. **Microservices per domain**: independent scaling and deploys. Cost: distributed transactions/sagas for every cross-domain invariant (e.g. return refund decision → COD adjustment), service discovery, more infra, more failure modes; security surface grows (service-to-service auth).
3. **Do nothing / no backend (spreadsheet + scripts)**: no tenant isolation, no audit; fails CLAUDE.md requirements.

## Decision
Option 1. Modules (identity, workspaces, customers, orders, shipments, exception-center, returns, cod, integrations, jobs, audit, reporting) have explicit public in-process APIs; cross-module writes go through commands or outbox events. Enforced by lint import rules and an architecture test. Reversible: modules with clean boundaries can be extracted later.

## Consequences
- Data model: single schema; module owns its tables ([05 §4.1](../05_ARCHITECTURE.md)).
- Ops: one image, two entrypoints (`server`, `worker`).
- Tests: integration tests can span modules on one real DB.
- Risk: boundary erosion — mitigated by CI rule (NFR-016).

## Verification
Falsified if, under real pilot load, p95 job latency > 1 min or DB CPU > 70% sustained cannot be fixed by indexing/query work, or a module needs a different runtime. Measure via job metrics and DB stats in M7.

## Sources
CLAUDE.md §3–§4 (owner constraints). No external source required.
