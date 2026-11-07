# ADR-0005: Separate state machines per domain

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: FR-015, FR-021, FR-026, FR-035, FR-039…FR-043; CLAUDE.md §6

## Context
Order commercial status, shipment logistics status, exception workflow, return workflow and reconciliation status have different authorities (storefront, carrier, OrderBridge) and different lifecycles. A single "status" column would force one source to overwrite another's facts (e.g. storefront "cancelled" overwriting carrier "delivered").

## Alternatives
1. **Five independent state machines** (Order, Shipment, Exception, Return, Reconciliation — the latter with three dimensions: matching, settlement, review), each with an explicit transition table, guards, actors and events. Cross-domain effects via commands/outbox events.
2. **Single unified order status** (common in simple OMS): easy UI, but loses facts and makes conflicts invisible.
3. **Generic workflow engine / builder**: flexible, but out of MVP scope (CLAUDE.md §3) and hides invariants in configuration.
4. **Do nothing (free-text statuses)**: no guarantees.

## Decision
Option 1, exactly as specified in [02 §6](../02_REQUIREMENTS.md#6-state-machines). Transition tables are code (pure functions) with exhaustive tests; illegal transitions return 409. Conflicts between sources create exceptions rather than overwrites.

## Consequences
- UI must show several statuses side by side (order, shipment, settlement) — designed in [04](../04_UX_SPECIFICATION.md).
- More enums and history tables; acceptable.
- Mapping from provider statuses needs maintenance (versioned mappings).

## Verification
Exhaustive transition-matrix tests (every from×to pair) for each machine; property test: random event sequences never produce an illegal state. Falsified if pilot users cannot interpret parallel statuses in usability sessions (then improve presentation, not merge machines).

## Sources
CLAUDE.md §6; reference/09 §A–§B.
