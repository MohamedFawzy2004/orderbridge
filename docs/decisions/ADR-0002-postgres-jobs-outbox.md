# ADR-0002: PostgreSQL-backed jobs, transactional outbox and inbox (no Redis, no Kafka)

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: FR-022, FR-046…FR-048, NFR-013, NFR-014

## Context
Webhooks, imports, matching runs, exception rules and backfills need asynchronous, retryable, idempotent processing. A business state change and the event announcing it must not diverge (dual-write problem).

## Alternatives
1. **PostgreSQL tables for jobs/outbox/inbox**, claimed with `SELECT … FOR UPDATE SKIP LOCKED` and leases: atomic with business writes, one system to back up, inspectable with SQL. Limits: throughput lower than dedicated brokers; polling latency (seconds).
2. **Redis-based queue (e.g. BullMQ)**: fast, mature. But a second datastore whose writes are not atomic with PostgreSQL → needs outbox anyway; extra service to secure/back up; persistence configuration matters for durability.
3. **Kafka / managed broker**: high throughput, replay. Heavy operational cost, overkill for expected volume; still needs outbox for atomicity.
4. **Do nothing (synchronous processing in request)**: webhook timeouts, lost events, WooCommerce disables webhook after repeated failures (RL-02).

## Decision
Option 1. `jobs`, `outbox_events`, `webhook_inbox`, `processed_events` tables ([06 §4.6](../06_DATABASE_ERD.md)). Worker polls with short interval and `LISTEN/NOTIFY` as an optional wake-up hint (not a delivery guarantee). Exponential backoff with jitter, max attempts, `DEAD`/`QUARANTINED` states visible in console.

## Consequences
- Every handler must be idempotent (effect keys).
- Job table bloat → retention job + autovacuum tuning.
- No cross-process pub/sub; consumers run in the worker.

## Verification
Falsified if fixture tests show claim contention or latency > 60 s p95 at 10× expected pilot volume, or vacuum cannot keep tables healthy. Measured in M7 performance tests (T-073).

## Sources
reference/09 §D; WooCommerce webhook docs (RL-02, checked 2026-11-08).
